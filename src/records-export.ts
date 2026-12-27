import type { Collection } from "./collections.ts";
import type { Transaction } from "./transaction-history.ts";

const HEADERS = ["Date", "Type", "Title", "Category", "Amount (PHP)", "Wallet", "From wallet", "To wallet", "Collection",
  "Person", "Note", "Receipt", "Status", "Void reason", "Recorded by", "Recorded at", "Transaction ID"];

const recordedAt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila", dateStyle: "short", timeStyle: "short" });

export function transactionsBetween(transactions: readonly Transaction[], from: string, to: string): Transaction[] {
  return transactions.filter((transaction) => transaction.date >= from && transaction.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// Spreadsheets run text that starts like a formula, so a leading apostrophe marks it as plain text.
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function recordsCsv(transactions: readonly Transaction[], collections: readonly Collection[]): string {
  const rows = transactions.map((transaction) => {
    const collection = collections.find((entry) => entry.id === transaction.collectionId);
    return [
      transaction.date,
      transaction.type[0].toUpperCase() + transaction.type.slice(1),
      transaction.description,
      transaction.category ?? "",
      transaction.amount.toFixed(2),
      transaction.wallet ?? "",
      transaction.fromWallet ?? "",
      transaction.toWallet ?? "",
      collection?.title ?? "",
      collection?.members?.find((member) => member.id === transaction.collectionMemberId)?.name ?? "",
      transaction.note ?? "",
      transaction.hasReceipt ? "Yes" : "No",
      transaction.void ? "Voided" : "Active",
      transaction.void?.reason ?? "",
      transaction.createdByPosition ?? "",
      transaction.createdAt ? recordedAt.format(new Date(transaction.createdAt)) : "",
      transaction.id,
    ];
  });
  // The leading mark tells Excel the file is UTF-8, so ₱ and ñ survive.
  return "\uFEFF" + [HEADERS, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
