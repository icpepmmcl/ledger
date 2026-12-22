import type { Wallet } from "./accounts.ts";
import { firstAvailableMonth, formatDateLabel, monthIndex } from "./transaction-calendar.ts";
import { formatTransactionAmount, type Transaction } from "./transaction-history.ts";

export function matchingSearchMonths(
  transactions: readonly Transaction[],
  wallets: readonly Wallet[],
  positions: readonly string[],
  selected: ReadonlySet<string>,
  activeTypes: ReadonlySet<string>,
  rawTerm: string,
  today: Date,
): number[] {
  const term = rawTerm.toLocaleLowerCase();
  const months = new Set<number>();
  for (const transaction of transactions) {
    if (activeTypes.size > 0 && !activeTypes.has(transaction.type)) continue;
    const walletNames = [transaction.wallet, transaction.fromWallet, transaction.toWallet]
      .filter((name): name is string => Boolean(name));
    const transactionPositions = walletNames
      .map((name) => wallets.find((wallet) => wallet.name === name)?.position)
      .filter((position): position is string => Boolean(position));
    if (selected.size !== positions.length &&
        !transactionPositions.some((position) => selected.has(position))) continue;
    const historyText = transaction.editHistory.map((edit) => `${edit.description} ${edit.amount}`).join(" ");
    const searchableText = [
      transaction.date,
      formatDateLabel(transaction.date),
      transaction.description,
      transaction.category,
      formatTransactionAmount(transaction.type, transaction.amount),
      ...walletNames,
      historyText,
    ].filter(Boolean).join(" ").toLocaleLowerCase();
    if (!searchableText.includes(term)) continue;
    const [year, month] = transaction.date.split("-").map(Number);
    const monthNumber = year * 12 + month - 1;
    if (monthNumber >= firstAvailableMonth(today) && monthNumber <= monthIndex(today)) {
      months.add(monthNumber);
    }
  }
  return [...months].sort((a, b) => a - b);
}
