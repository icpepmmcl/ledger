import { addAccountWallet, createAccount, type Wallet } from "./accounts.ts";
import type { Catalog } from "./catalog.ts";
import { LedgerRequestError, type Ledger, type LedgerAction, type LedgerSnapshot, type ReceiptInput } from "./ledger-api.ts";
import { EARLIEST_LEDGER_DATE, ledgerToday, monthDates, monthIndex } from "./transaction-calendar.ts";
import type { Transaction } from "./transaction-history.ts";
import { createInitialBalanceTransactions, createTransaction, editTransaction, type TransactionInput } from "./transactions.ts";
import { MAX_RECEIPT_BYTES, RECEIPT_TYPES, receiptFilename, receiptType } from "./receipt-validation.ts";

export const mockCatalog: Catalog = {
  positions: ["Treasurer", "Auditor", "Secretary"],
  walletTypes: ["Cash", "GCash", "Bank"],
};

export function isMockEnvironment(development: boolean, hostname: string): boolean {
  const host = hostname.toLowerCase();
  return development || host === "localhost" || host.endsWith(".localhost") ||
    host === "::1" || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

function fail(message: string): never {
  throw new LedgerRequestError(message, false);
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return fail("The mock request contains invalid text.");
  return value;
}

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fail("The mock request contains an invalid amount.");
  return value;
}

function validDate(value: unknown): string {
  const date = text(value);
  const today = ledgerToday();
  const todayKey = monthDates(monthIndex(today), today)[0];
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date || date < EARLIEST_LEDGER_DATE || date > todayKey) {
    return fail("Choose a date between August 1, 2026 and today.");
  }
  return date;
}

function withActor(transaction: Transaction): Transaction {
  return { ...transaction, createdBy: "mock-officer", createdByPosition: "Mock officer", createdAt: new Date().toISOString() };
}

function openingTransactions(wallets: Wallet[], date: string): Transaction[] {
  return createInitialBalanceTransactions(wallets, date).map((transaction) => {
    const wallet = wallets.find((entry) => entry.name === transaction.wallet);
    if (!wallet) return fail("The mock opening wallet could not be found.");
    return withActor({ ...transaction, walletId: wallet.id });
  });
}

function validateHistory(snapshot: LedgerSnapshot): Map<string, number> {
  const balances = new Map(snapshot.wallets.map((wallet) => [wallet.id, 0]));
  const transactions = [...snapshot.transactions].sort((a, b) => a.date.localeCompare(b.date));
  for (const transaction of transactions) {
    if (transaction.void) continue;
    const source = transaction.type === "transfer" ? transaction.fromWalletId : transaction.walletId;
    const destination = transaction.type === "transfer" ? transaction.toWalletId : undefined;
    if (!source || !balances.has(source) || (transaction.type === "transfer" && (!destination || !balances.has(destination)))) {
      return fail("A mock transaction references an invalid wallet.");
    }
    const cents = Math.round(transaction.amount * 100);
    const sourceBalance = balances.get(source)! + (transaction.type === "income" ? cents : -cents);
    if (sourceBalance < 0 || !Number.isSafeInteger(sourceBalance)) return fail("This change would make a historical wallet balance negative or too large.");
    balances.set(source, sourceBalance);
    if (destination) {
      const targetBalance = balances.get(destination)! + cents;
      if (!Number.isSafeInteger(targetBalance)) return fail("The resulting wallet balance is too large.");
      balances.set(destination, targetBalance);
    }
  }
  return balances;
}

export class MockLedger implements Ledger {
  private snapshot: LedgerSnapshot;
  private readonly requests = new Map<string, { signature: string; snapshot: LedgerSnapshot }>();
  private readonly receipts = new Map<string, { blob: Blob; name: string }>();
  private readonly receiptVersions = new Map<string, { transactionId: string; receipt: { blob: Blob; name: string } }>();

  constructor() {
    const today = ledgerToday();
    const todayKey = monthDates(monthIndex(today), today)[0];
    const openingDate = todayKey >= EARLIEST_LEDGER_DATE ? EARLIEST_LEDGER_DATE : todayKey;
    const wallet: Wallet = { id: "mock-cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 1000 };
    const sampleIncome: Transaction = withActor({
      id: "mock-income", date: todayKey, type: "income", description: "Sample income",
      amount: 100, initialAmount: 100, category: "Sample", wallet: wallet.name, walletId: wallet.id, editHistory: [],
    });
    this.snapshot = {
      canWrite: true, voidEnabled: true, receiptsEnabled: true, wallets: [wallet],
      transactions: [...openingTransactions([{ ...wallet, balance: 900 }], openingDate), sampleIncome],
    };
  }

  async load(): Promise<LedgerSnapshot> {
    return structuredClone(this.snapshot);
  }

  async setReceipt(requestId: string, transactionId: string, input: ReceiptInput): Promise<LedgerSnapshot> {
    const file = input.file;
    if (!file.name.trim() || [...file.name].length > 255 || !RECEIPT_TYPES.has(file.type) ||
        file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
      return fail("Choose a JPEG, PNG or WebP receipt up to 10 MB. PDF uploads are temporarily unavailable.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (receiptType(bytes) !== file.type) return fail("The receipt file type does not match its contents.");
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((value) => value.toString(16).padStart(2, "0")).join("");
    const name = receiptFilename(transactionId, file.type);
    const details = JSON.stringify([name, file.type, hash]);
    const receipt = { blob: file, name };
    const reason = input.reason?.trim() ?? "";
    if (reason.length > 500) return fail("The receipt reason is too long.");
    const signature = JSON.stringify(["set_receipt", transactionId, details, reason]);
    const previous = this.requests.get(requestId);
    if (previous) {
      if (previous.signature !== signature) return fail("This mock request ID was already used for a different change.");
      return structuredClone(previous.snapshot);
    }
    const next = structuredClone(this.snapshot);
    const transaction = next.transactions.find((entry) => entry.id === transactionId);
    if (!transaction || transaction.void) return fail("The transaction was not found or is voided.");
    if (transaction.hasReceipt && !reason) return fail("Enter a reason for changing the receipt.");
    const versionId = crypto.randomUUID();
    transaction.editHistory.push({
      description: transaction.hasReceipt ? `Receipt changed: ${reason}` : "Receipt added",
      kind: "receipt", receiptVersionId: versionId, amount: transaction.amount, createdAt: new Date().toISOString(),
      createdBy: "mock-officer", createdByPosition: "Mock officer",
    });
    transaction.hasReceipt = true;
    this.snapshot = next;
    this.receipts.set(transactionId, receipt);
    this.receiptVersions.set(versionId, { transactionId, receipt });
    this.requests.set(requestId, { signature, snapshot: structuredClone(next) });
    return structuredClone(next);
  }

  async getReceipt(transactionId: string, versionId?: string): Promise<{ blob: Blob; name: string }> {
    const version = versionId ? this.receiptVersions.get(versionId) : undefined;
    const receipt = versionId ? (version?.transactionId === transactionId ? version.receipt : undefined)
      : this.receipts.get(transactionId);
    if (!receipt) return fail("The receipt was not found.");
    return receipt;
  }

  watch(_onChange: () => void, onConnected: () => void, _onError: (error: unknown) => void): () => void {
    let active = true;
    queueMicrotask(() => { if (active) onConnected(); });
    return () => { active = false; };
  }

  async apply(requestId: string, action: LedgerAction, payload: Record<string, unknown>): Promise<LedgerSnapshot> {
    const signature = JSON.stringify([action, payload]);
    const previous = this.requests.get(requestId);
    if (previous) {
      if (previous.signature !== signature) return fail("This mock request ID was already used for a different change.");
      return structuredClone(previous.snapshot);
    }
    const next = structuredClone(this.snapshot);
    if (action === "create_account") {
      const position = text(payload.position);
      const date = validDate(payload.date);
      if (!Array.isArray(payload.amounts)) return fail("Select valid wallet amounts.");
      const amounts = payload.amounts.map((entry: unknown) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return fail("Select valid wallet amounts.");
        const amount = entry as Record<string, unknown>;
        return { type: text(amount.type), balance: number(amount.balance) };
      });
      const result = createAccount(next.wallets, position, amounts, mockCatalog);
      if (result.error !== undefined) return fail(result.error);
      next.wallets = result.wallets;
      next.transactions.push(...openingTransactions(next.wallets.filter((wallet) =>
        wallet.position === position && amounts.some((amount) => amount.type === wallet.type)), date));
    } else if (action === "add_wallet") {
      const date = validDate(payload.date);
      const result = addAccountWallet(next.wallets, text(payload.position), text(payload.type), number(payload.balance), mockCatalog);
      if (result.error !== undefined) return fail(result.error);
      next.wallets = result.wallets;
      next.transactions.push(...openingTransactions([result.wallet], date));
    } else if (action === "create_transaction") {
      const type = payload.type;
      if (type !== "income" && type !== "expense" && type !== "transfer") return fail("Select a valid transaction type.");
      const input: TransactionInput = {
        id: crypto.randomUUID(), date: validDate(payload.date), type, description: text(payload.description),
        amount: number(payload.amount), category: type === "transfer" ? "" : text(payload.category),
        walletId: text(payload.walletId), toWalletId: type === "transfer" ? text(payload.toWalletId) : "",
      };
      const result = createTransaction(next.wallets, next.transactions, input);
      if (result.error !== undefined) return fail(result.error);
      next.wallets = result.wallets;
      next.transactions.push(withActor({
        ...result.transaction,
        ...(type === "transfer" ? { fromWalletId: input.walletId, toWalletId: input.toWalletId } : { walletId: input.walletId }),
      }));
    } else if (action === "edit_transaction") {
      const index = next.transactions.findIndex((transaction) => transaction.id === payload.transactionId);
      if (index < 0) return fail("The mock transaction could not be found.");
      const result = editTransaction(next.wallets, next.transactions[index], number(payload.amount), text(payload.reason));
      if (result.error !== undefined) return fail(result.error);
      const history = result.transaction.editHistory;
      history[history.length - 1] = { ...history[history.length - 1], createdBy: "mock-officer", createdByPosition: "Mock officer" };
      next.wallets = result.wallets;
      next.transactions[index] = result.transaction;
    } else if (action === "void_transaction") {
      const transaction = next.transactions.find((item) => item.id === payload.transactionId);
      if (!transaction || transaction.void) return fail("The transaction was not found or is already voided.");
      const reason = text(payload.reason).trim();
      if (number(payload.expectedAmount) !== transaction.amount ||
          number(payload.expectedEditCount) !== transaction.editHistory.length) {
        return fail("The transaction changed. Refresh it before voiding.");
      }
      transaction.void = {
        reason, createdBy: "mock-officer", createdByPosition: "Mock officer", createdAt: new Date().toISOString(),
      };
    } else {
      return fail("This mock ledger action is not supported.");
    }
    const balances = validateHistory(next);
    if (action === "void_transaction") {
      next.wallets = next.wallets.map((wallet) => {
        const balance = balances.get(wallet.id)! / 100;
        return { ...wallet, balance, inactive: balance > 0 ? false : wallet.inactive };
      });
    }
    this.snapshot = next;
    this.requests.set(requestId, { signature, snapshot: structuredClone(next) });
    return structuredClone(next);
  }
}
