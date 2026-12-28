import { addAccountWallet, createAccount, type Wallet } from "./accounts.ts";
import type { Catalog } from "./catalog.ts";
import { LedgerRequestError, type Ledger, type LedgerAction, type LedgerSnapshot, type ReceiptInput } from "./ledger-api.ts";
import { EARLIEST_LEDGER_DATE, ledgerToday, monthDates, monthIndex } from "./transaction-calendar.ts";
import { voidEditCount, type Transaction } from "./transaction-history.ts";
import { createInitialBalanceTransactions, createTransaction, editTransaction, editTransactionDate, editTransactionNote, editTransactionTitle, type TransactionInput } from "./transactions.ts";
import { findMember, isOpenCollection, memberAssignmentError, membersError, membersGoal, type Collection, type CollectionMember } from "./collections.ts";
import { MAX_RECEIPT_BYTES, RECEIPT_TYPES, RECEIPT_UPLOAD_ERROR, receiptFilename, receiptType } from "./receipt-validation.ts";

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

// Extra rows for previewing the public page. The officer mock ledger does not include them.
export function withPublicSamples(snapshot: LedgerSnapshot): LedgerSnapshot {
  const today = ledgerToday();
  const date = monthDates(monthIndex(today), today)[0];
  const sample = (id: string, type: Transaction["type"], amount: number, description: string, extra: Partial<Transaction> = {}): Transaction =>
    withActor({ id, date, type, amount, initialAmount: amount, description, editHistory: [], ...extra });
  const payment = { collectionId: "sample-collection", collectionMemberId: "sample-member", category: "Dues" };
  return {
    ...snapshot,
    wallets: snapshot.wallets.map((wallet, index) => index === 0 ? { ...wallet, balance: wallet.balance + 900 } : wallet),
    collections: [...(snapshot.collections ?? []), {
      id: "sample-collection", title: "Sample collection", target: 1800, editHistory: [],
      members: [{ id: "sample-member", name: "Sample person", goal: 1800 }],
    }],
    transactions: [
      ...snapshot.transactions,
      sample("sample-dues-1", "income", 450, "Membership dues", payment),
      sample("sample-dues-2", "income", 450, "Membership dues", payment),
      sample("sample-supplies", "expense", 120, "Printing", { category: "Supplies" }),
      sample("sample-transfer", "transfer", 200, "Move to bank"),
      sample("sample-voided", "expense", 75, "Duplicate entry", {
        void: { reason: "Private void reason", createdAt: new Date().toISOString(), createdBy: "mock-user", createdByPosition: "Treasurer" },
      }),
    ],
  };
}

// A typed name joins a collection without set amounts, unless that person is already listed.
function resolveMember(collection: Collection, payload: Record<string, unknown>): string {
  const name = typeof payload.memberName === "string" ? payload.memberName.trim() : "";
  if (!name) return typeof payload.memberId === "string" ? payload.memberId : "";
  const members = collection.members ?? [];
  const existing = findMember(members, name);
  if (existing) return existing.id;
  if (!isOpenCollection(collection)) return fail("Select a person in this collection.");
  const added = { id: crypto.randomUUID(), name, goal: null };
  const problem = membersError([...members, added], true);
  if (problem) return fail(problem);
  collection.members = [...members, added];
  return added.id;
}

export class MockLedger implements Ledger {
  private snapshot: LedgerSnapshot;
  private readonly requests = new Map<string, { signature: string; snapshot: LedgerSnapshot }>();
  private readonly receipts = new Map<string, { blob: Blob; name: string }>();
  private readonly receiptVersions = new Map<string, { transactionId: string; receipt: { blob: Blob; name: string } }>();

  // Tests start from the small ledger below; the app's demo passes a fuller one.
  constructor(prepare: (snapshot: LedgerSnapshot) => LedgerSnapshot = (snapshot) => snapshot) {
    const today = ledgerToday();
    const todayKey = monthDates(monthIndex(today), today)[0];
    const openingDate = todayKey >= EARLIEST_LEDGER_DATE ? EARLIEST_LEDGER_DATE : todayKey;
    const wallet: Wallet = { id: "mock-cash", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 1000 };
    const sampleIncome: Transaction = withActor({
      id: "mock-income", date: todayKey, type: "income", description: "Sample income",
      amount: 100, initialAmount: 100, category: "Sample", wallet: wallet.name, walletId: wallet.id, editHistory: [],
    });
    this.snapshot = {
      canWrite: true, voidEnabled: true, flagsEnabled: true, receiptsEnabled: true, transactionReceiptCreationEnabled: true,
      categoryEditsEnabled: true, titleEditsEnabled: true, dateEditsEnabled: true, notesEnabled: true, collectionsEnabled: true, collectionGoalsOptional: true, collectionLifecycleEnabled: true, collectionMembersEnabled: true, collectionOpenAmountsEnabled: true, collectionExpensesEnabled: true, collectionReturnsEnabled: true, collections: [], officerPosition: "Mock officer", wallets: [wallet],
      transactions: [...openingTransactions([{ ...wallet, balance: 900 }], openingDate), sampleIncome],
    };
    this.snapshot = prepare(this.snapshot);
  }

  async load(): Promise<LedgerSnapshot> {
    return structuredClone(this.snapshot);
  }

  async setReceipt(requestId: string, transactionId: string, input: ReceiptInput): Promise<LedgerSnapshot> {
    const file = input.file;
    if (!file.name.trim() || [...file.name].length > 255 || !RECEIPT_TYPES.has(file.type) ||
        file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
      return fail(RECEIPT_UPLOAD_ERROR);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (receiptType(bytes) !== file.type) return fail("The receipt file type does not match its contents.");
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((value) => value.toString(16).padStart(2, "0")).join("");
    const name = receiptFilename(transactionId, file.type, input.title, input.version);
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
    if (action === "set_flag") {
      const transaction = next.transactions.find((entry) => entry.id === payload.transactionId);
      if (!transaction) return fail("The transaction was not found.");
      if (payload.note === null) delete transaction.flag;
      else {
        const note = text(payload.note).trim();
        if (note.length > 200) return fail("Explain the flag in 200 characters or fewer.");
        transaction.flag = note;
      }
    } else if (action === "create_account") {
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
    } else if (action === "create_collection" || action === "edit_collection") {
      const title = text(payload.title).trim();
      const existing = action === "edit_collection"
        ? next.collections!.find((item) => item.id === payload.collectionId) : undefined;
      if (action === "edit_collection" && !existing) return fail("The collection could not be found.");
      let members: CollectionMember[] = existing?.members ?? [];
      if (payload.members !== undefined) {
        if (!Array.isArray(payload.members)) return fail("The mock request contains invalid people.");
        members = payload.members.map((value: unknown) => {
          if (!value || typeof value !== "object") return fail("The mock request contains invalid people.");
          const member = value as Record<string, unknown>;
          if (member.id !== undefined && !existing?.members?.some((item) => item.id === member.id)) {
            return fail("The collection changed. Refresh it before editing.");
          }
          return {
            id: member.id === undefined ? crypto.randomUUID() : text(member.id),
            name: text(member.name).trim(), goal: member.goal === null ? null : number(member.goal),
          };
        });
        const problem = membersError(members, true);
        if (problem) return fail(problem);
        if (new Set(members.map((member) => member.id)).size !== members.length) {
          return fail("The mock request contains invalid people.");
        }
      }
      const acceptsSponsors = members.length > 0 &&
        (typeof payload.acceptsSponsors === "boolean" ? payload.acceptsSponsors : existing?.acceptsSponsors === true);
      const target = members.some((member) => member.goal !== null) ? membersGoal(members)
        : payload.target === null ? null : number(payload.target);
      if (title.length > 200 || (target !== null && (target <= 0 || !Number.isSafeInteger(Math.round(target * 100)) ||
          Math.abs(target * 100 - Math.round(target * 100)) > 0.000001))) {
        return fail("Enter a title and a valid target greater than zero.");
      }
      const history = { description: action === "create_collection" ? "Collection created" : `Edited collection: ${text(payload.reason).trim()}`,
        createdAt: new Date().toISOString(), createdByPosition: "Mock officer" };
      if (action === "create_collection") {
        next.collections!.push({ id: crypto.randomUUID(), title, target, archived: false, members, acceptsSponsors, editHistory: [history] });
      } else {
        const collection = existing!;
        if (collection.title === title && collection.target === target &&
            JSON.stringify(collection.members ?? []) === JSON.stringify(members) &&
            Boolean(collection.acceptsSponsors) === acceptsSponsors) return fail("Change the title, goal, or people.");
        if (collection.title !== payload.expectedTitle || collection.target !== payload.expectedTarget ||
            (payload.expectedMembers !== undefined && JSON.stringify(collection.members ?? []) !== JSON.stringify(payload.expectedMembers)) ||
            (payload.expectedAcceptsSponsors !== undefined && Boolean(collection.acceptsSponsors) !== payload.expectedAcceptsSponsors)) {
          return fail("The collection changed. Refresh it before editing.");
        }
        if (next.transactions.some((entry) => entry.collectionId === collection.id && entry.collectionMemberId &&
            !members.some((member) => member.id === entry.collectionMemberId))) {
          return fail("People with linked transactions cannot be removed.");
        }
        collection.members = members;
        collection.acceptsSponsors = acceptsSponsors;
        collection.title = title;
        collection.target = target;
        collection.editHistory.push(history);
      }
    } else if (action === "set_collection_archived" || action === "delete_collection") {
      const collection = next.collections!.find((item) => item.id === payload.collectionId);
      if (!collection) return fail("The collection could not be found.");
      const reason = text(payload.reason).trim();
      if (reason.length > 500) return fail("Enter a reason for the change.");
      if (collection.title !== payload.expectedTitle || collection.target !== payload.expectedTarget ||
          Boolean(collection.archived) !== payload.expectedArchived) {
        return fail("The collection changed. Refresh it before editing.");
      }
      if (action === "delete_collection") {
        if (next.transactions.some((entry) => entry.collectionId === collection.id)) {
          return fail("Unlink all transactions before deleting the collection.");
        }
        next.collections = next.collections!.filter((item) => item.id !== collection.id);
      } else {
        if (typeof payload.archived !== "boolean" || payload.archived === Boolean(collection.archived)) {
          return fail("Choose a different archive state.");
        }
        collection.archived = payload.archived;
        collection.editHistory.push({ description: `${collection.archived ? "Archived" : "Restored"} collection: ${reason}`,
          createdAt: new Date().toISOString(), createdByPosition: "Mock officer" });
      }
    } else if (action === "set_transaction_collection") {
      const transaction = next.transactions.find((entry) => entry.id === payload.transactionId);
      if (!transaction || transaction.type === "transfer" || transaction.void) return fail("Select an active income or expense transaction.");
      if ((transaction.collectionId ?? "") !== payload.expectedCollectionId) return fail("The transaction changed. Refresh it before linking.");
      const collectionId = typeof payload.collectionId === "string" ? payload.collectionId : "";
      const target = next.collections!.find((item) => item.id === collectionId && !item.archived);
      if (collectionId && !target) return fail("Select an active collection.");
      const income = transaction.type === "income";
      if ((transaction.collectionMemberId ?? "") !== (payload.expectedMemberId ?? "")) return fail("The transaction changed. Refresh it before linking.");
      const memberId = target ? resolveMember(target, payload) : "";
      // An expense only names a person when money is returned to them.
      const problem = target && (income || memberId) ? memberAssignmentError(target, memberId) : null;
      if (problem) return fail(problem);
      if ((transaction.collectionId ?? "") === collectionId && (transaction.collectionMemberId ?? "") === memberId) {
        return fail("Choose a different collection or person.");
      }
      const reason = text(payload.reason).trim();
      for (const id of new Set([transaction.collectionId, collectionId])) {
        const collection = next.collections!.find((item) => item.id === id);
        if (collection) collection.editHistory.push({ description: `${id === collectionId ? "Linked" : "Unlinked"} ${transaction.description}: ${reason}`,
          createdAt: new Date().toISOString(), createdByPosition: "Mock officer" });
      }
      if (collectionId) transaction.collectionId = collectionId;
      else delete transaction.collectionId;
      if (memberId) transaction.collectionMemberId = memberId;
      else delete transaction.collectionMemberId;
    } else if (action === "create_transaction" || action === "create_collected_income") {
      const type = payload.type;
      if (type !== "income" && type !== "expense" && type !== "transfer") return fail("Select a valid transaction type.");
      const input: TransactionInput = {
        id: payload.transactionId === undefined ? crypto.randomUUID() : text(payload.transactionId),
        date: validDate(payload.date), type, description: text(payload.description),
        amount: number(payload.amount), category: type === "transfer" ? "" :
          typeof payload.category === "string" ? payload.category : fail("The mock request contains an invalid category."),
        walletId: text(payload.walletId), toWalletId: type === "transfer" ? text(payload.toWalletId) : "",
        note: typeof payload.note === "string" ? payload.note : "",
      };
      if (next.transactions.some((transaction) => transaction.id === input.id)) return fail("The transaction ID is already in use.");
      const result = createTransaction(next.wallets, next.transactions, input);
      if (result.error !== undefined) return fail(result.error);
      const collectionId = action === "create_collected_income" ? text(payload.collectionId) : "";
      const linked = next.collections!.find((item) => item.id === collectionId && !item.archived);
      if (collectionId && (type === "transfer" || !linked)) return fail("Select an active collection.");
      const memberId = linked ? resolveMember(linked, payload) : "";
      if (linked) {
        const problem = type === "income" || memberId ? memberAssignmentError(linked, memberId) : null;
        if (problem) return fail(problem);
        linked.editHistory.push({
          description: `Linked ${result.transaction.description}`, createdAt: new Date().toISOString(),
          createdByPosition: "Mock officer",
        });
      }
      next.wallets = result.wallets;
      next.transactions.push(withActor({
        ...result.transaction,
        ...(collectionId ? { collectionId } : {}),
        ...(memberId ? { collectionMemberId: memberId } : {}),
        ...(type === "transfer" ? { fromWalletId: input.walletId, toWalletId: input.toWalletId } : { walletId: input.walletId }),
      }));
    } else if (action === "edit_transaction") {
      const index = next.transactions.findIndex((transaction) => transaction.id === payload.transactionId);
      if (index < 0) return fail("The mock transaction could not be found.");
      if (typeof payload.date === "string") {
        const transaction = next.transactions[index];
        if (transaction.void) return fail("The transaction was not found or is voided.");
        if (transaction.date !== payload.expectedDate) return fail("The transaction changed. Refresh it before editing.");
        const result = editTransactionDate(transaction, payload.date, text(payload.reason), EARLIEST_LEDGER_DATE, monthDates(monthIndex(ledgerToday()), ledgerToday())[0]);
        if (result.error !== undefined) return fail(result.error);
        const history = result.transaction.editHistory;
        history[history.length - 1] = { ...history[history.length - 1], createdBy: "mock-officer", createdByPosition: "Mock officer" };
        next.transactions[index] = result.transaction;
      } else if (typeof payload.note === "string") {
        const transaction = next.transactions[index];
        if ((transaction.note ?? "") !== payload.expectedNote) return fail("The transaction changed. Refresh it before editing.");
        const result = editTransactionNote(transaction, payload.note, text(payload.reason));
        if (result.error !== undefined) return fail(result.error);
        const history = result.transaction.editHistory;
        history[history.length - 1] = { ...history[history.length - 1], createdBy: "mock-officer", createdByPosition: "Mock officer" };
        next.transactions[index] = result.transaction;
      } else if (typeof payload.title === "string") {
        const transaction = next.transactions[index];
        if (transaction.void) return fail("The transaction was not found or is voided.");
        if (transaction.description !== payload.expectedTitle) return fail("The transaction changed. Refresh it before editing.");
        const result = editTransactionTitle(transaction, payload.title, text(payload.reason));
        if (result.error !== undefined) return fail(result.error);
        const history = result.transaction.editHistory;
        history[history.length - 1] = { ...history[history.length - 1], createdBy: "mock-officer", createdByPosition: "Mock officer" };
        next.transactions[index] = result.transaction;
      } else if (typeof payload.category === "string" || payload.category === null) {
        const transaction = next.transactions[index];
        if ((transaction.category ?? null) !== payload.expectedCategory) return fail("The transaction changed. Refresh it before editing.");
        const category = typeof payload.category === "string" ? payload.category : "";
        const reason = text(payload.reason).trim();
        if (!reason) return fail("Enter a reason for the edit.");
        if (transaction.void) return fail("Voided transactions cannot be edited.");
        if (transaction.type === "transfer") return fail("Transfers do not have categories.");
        if (category.trim() === (transaction.category ?? "")) return fail("Enter a category different from the current category.");
        if (category.trim()) transaction.category = category.trim();
        else delete transaction.category;
        transaction.editHistory.push({
          description: reason,
          kind: "category",
          category: category.trim() || null,
          amount: transaction.amount,
          createdAt: new Date().toISOString(),
          createdBy: "mock-officer",
          createdByPosition: "Mock officer",
        });
      } else {
        if (payload.expectedAmount !== undefined &&
            Math.round(number(payload.expectedAmount) * 100) !== Math.round(next.transactions[index].amount * 100)) {
          return fail("The transaction changed. Refresh it before editing.");
        }
        const result = editTransaction(next.wallets, next.transactions[index], number(payload.amount), text(payload.reason));
        if (result.error !== undefined) return fail(result.error);
        const history = result.transaction.editHistory;
        history[history.length - 1] = { ...history[history.length - 1], createdBy: "mock-officer", createdByPosition: "Mock officer" };
        next.wallets = result.wallets;
        next.transactions[index] = result.transaction;
      }
    } else if (action === "void_transaction") {
      const transaction = next.transactions.find((item) => item.id === payload.transactionId);
      if (!transaction || transaction.void) return fail("The transaction was not found or is already voided.");
      const reason = text(payload.reason).trim();
      if (number(payload.expectedAmount) !== transaction.amount ||
          number(payload.expectedEditCount) !== voidEditCount(transaction)) {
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
