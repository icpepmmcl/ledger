import type { Wallet } from "./accounts.ts";
import { formatDateLabel, monthIndex } from "./transaction-calendar.ts";
import { formatHistoryAmount, formatTransactionAmount, transactionHistoryEntries, type Transaction } from "./transaction-history.ts";

export function matchesTransactionSearch(transaction: Transaction, rawTerm: string): boolean {
  const history = transactionHistoryEntries(transaction);
  const historyText = history.length === 0 ? [] : [
    "History",
    String(history.length),
    ...history.flatMap((entry, index) => [
      entry.description,
      entry.noteValue ?? "",
      entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "",
      entry.createdByPosition ? `By ${entry.createdByPosition}` : "",
      formatHistoryAmount(entry.amount, index === 0),
    ]),
  ];
  const searchableText = [
    transaction.date,
    formatDateLabel(transaction.date),
    transaction.description,
    transaction.note,
    transaction.createdByPosition ? `Recorded by ${transaction.createdByPosition}` : "",
    transaction.void ? `Voided ${transaction.void.reason} ${transaction.void.createdByPosition} ${transaction.void.createdBy} ${new Date(transaction.void.createdAt).toLocaleString()}` : "",
    transaction.category?.toLocaleLowerCase() === "initial balance" ? "" : transaction.category,
    formatTransactionAmount(transaction.type, transaction.amount),
    transaction.type === "transfer"
      ? `from ${transaction.fromWallet ?? ""} to ${transaction.toWallet ?? ""}`
      : `${transaction.type === "income" ? "to" : "from"} ${transaction.wallet ?? ""}`,
    ...historyText,
  ].filter(Boolean).join(" ").toLocaleLowerCase();
  return searchableText.includes(rawTerm.toLocaleLowerCase());
}

export function matchingSearchMonths(
  transactions: readonly Transaction[],
  wallets: readonly Wallet[],
  positions: readonly string[],
  selected: ReadonlySet<string>,
  activeTypes: ReadonlySet<string>,
  rawTerm: string,
  today: Date,
): number[] {
  const months = new Set<number>();
  for (const transaction of transactions) {
    if (activeTypes.size > 0 && !activeTypes.has(transaction.type)) continue;
    const walletReferences = [
      [transaction.walletId, transaction.wallet],
      [transaction.fromWalletId, transaction.fromWallet],
      [transaction.toWalletId, transaction.toWallet],
    ];
    const transactionPositions = walletReferences
      .filter(([id, name]) => id || name)
      .map(([id, name]) => wallets.find((wallet) => id ? wallet.id === id : wallet.name === name)?.position)
      .filter((position): position is string => Boolean(position));
    if (selected.size !== positions.length &&
        !transactionPositions.some((position) => selected.has(position))) continue;
    if (!matchesTransactionSearch(transaction, rawTerm)) continue;
    const [year, month] = transaction.date.split("-").map(Number);
    const monthNumber = year * 12 + month - 1;
    if (monthNumber <= monthIndex(today)) {
      months.add(monthNumber);
    }
  }
  return [...months].sort((a, b) => a - b);
}
