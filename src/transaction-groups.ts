import type { Transaction } from "./transaction-history.ts";

export type TransactionRun = {
  collectionId: string | null;
  transactions: Transaction[];
};

// Splits one day's transactions into runs of back-to-back cards from the same collection.
// Order is preserved. Transactions outside a collection are always their own run.
export function groupByCollection(transactions: readonly Transaction[]): TransactionRun[] {
  const runs: TransactionRun[] = [];
  for (const transaction of transactions) {
    const collectionId = transaction.collectionId ?? null;
    const last = runs.at(-1);
    if (collectionId !== null && last?.collectionId === collectionId) {
      last.transactions.push(transaction);
    } else {
      runs.push({ collectionId, transactions: [transaction] });
    }
  }
  return runs;
}

// Only two or more cards in a row are shown as a group; a single card keeps its own banner.
export function isGroupRun(run: TransactionRun): boolean {
  return run.collectionId !== null && run.transactions.length > 1;
}

// Voided transactions are counted but do not add to the total.
export function groupSummary(transactions: readonly Transaction[]): { count: number; total: number } {
  const cents = transactions.reduce(
    (sum, transaction) => sum + (transaction.void ? 0 : Math.round(transaction.amount * 100)),
    0,
  );
  return { count: transactions.length, total: cents / 100 };
}

export function groupCountLabel(count: number): string {
  return `${count} payment${count === 1 ? "" : "s"}`;
}
