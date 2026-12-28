import type { Wallet } from "./accounts.ts";
import type { LedgerAction } from "./ledger-api.ts";
import { formatAmount } from "./money.ts";
import { longDate } from "./transaction-calendar.ts";
import type { Transaction } from "./transaction-history.ts";

// All sums are in centavos, so they stay exact.
export const toCents = (amount: number): number => Math.round(amount * 100);

export type WalletChange = { walletId: string; cents: number };

// What one transaction does to each wallet. A voided one does nothing.
export function walletChanges(transaction: Transaction): WalletChange[] {
  if (transaction.void) return [];
  const cents = toCents(transaction.amount);
  if (transaction.type === "transfer") {
    return [
      ...(transaction.fromWalletId ? [{ walletId: transaction.fromWalletId, cents: -cents }] : []),
      ...(transaction.toWalletId ? [{ walletId: transaction.toWalletId, cents }] : []),
    ];
  }
  return transaction.walletId ? [{ walletId: transaction.walletId, cents: transaction.type === "income" ? cents : -cents }] : [];
}

// The first time a wallet drops below zero. Same-day entries count in the order they were recorded, as in the database.
export function firstShortfall(transactions: readonly Transaction[]): { walletId: string; date: string; cents: number } | null {
  const balances = new Map<string, number>();
  for (const transaction of [...transactions].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const change of walletChanges(transaction)) {
      const balance = (balances.get(change.walletId) ?? 0) + change.cents;
      balances.set(change.walletId, balance);
      if (balance < 0) return { walletId: change.walletId, date: transaction.date, cents: balance };
    }
  }
  return null;
}

// The transactions as they would be after a change, or null for changes that do not move money.
function afterChange(transactions: readonly Transaction[], action: LedgerAction, payload: Record<string, unknown>): Transaction[] | null {
  if (action === "create_transaction" || action === "create_collected_income") {
    const type = payload.type as Transaction["type"];
    const amount = Number(payload.amount);
    const walletId = String(payload.walletId);
    return [...transactions, {
      id: "", date: String(payload.date), type, amount, initialAmount: amount, description: "", editHistory: [],
      ...(type === "transfer" ? { fromWalletId: walletId, toWalletId: String(payload.toWalletId) } : { walletId }),
    }];
  }
  if (action !== "edit_transaction" && action !== "void_transaction") return null;
  return transactions.flatMap((transaction) => {
    if (transaction.id !== payload.transactionId) return [transaction];
    if (action === "void_transaction") return [];
    return [{
      ...transaction,
      ...(typeof payload.amount === "number" ? { amount: payload.amount } : {}),
      ...(typeof payload.date === "string" ? { date: payload.date } : {}),
    }];
  });
}

// The database decides whether a change is allowed. When it refuses one over a balance, this names the wallet and the day.
export function explainBalanceError(
  message: string,
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
  action: LedgerAction,
  payload: Record<string, unknown>,
): string {
  if (!/negative or too large/i.test(message)) return message;
  const changed = afterChange(transactions, action, payload);
  const shortfall = changed && firstShortfall(changed);
  const wallet = shortfall && wallets.find((entry) => entry.id === shortfall.walletId);
  if (!shortfall || !wallet) return message;
  const amount = formatAmount(Math.abs(shortfall.cents) / 100);
  return `This would leave ${wallet.position} ${wallet.type} at −₱${amount} on ${longDate(shortfall.date)}. ` +
    "Check the date and amount, or record any missing income first.";
}
