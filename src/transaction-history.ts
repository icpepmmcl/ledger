import { escapeHtml } from "./accounts.ts";
import { formatAmount } from "./money.ts";
import { formatDateLabel } from "./transaction-calendar.ts";

export type TransactionEdit = {
  description: string;
  kind?: "amount" | "receipt" | "category" | "title" | "date" | "note";
  receiptVersionId?: string;
  category?: string | null;
  titleValue?: string;
  dateValue?: string;
  noteValue?: string | null;
  // Amount after this edit, not the adjustment itself.
  amount: number;
  createdAt?: string;
  createdBy?: string;
  createdByPosition?: string;
};

export type TransactionVoid = {
  reason: string;
  createdAt: string;
  createdBy: string;
  createdByPosition: string;
};

export type Transaction = {
  id: string;
  date: string;
  type: "income" | "expense" | "transfer";
  amount: number;
  initialAmount: number;
  description: string;
  category?: string;
  wallet?: string;
  walletId?: string;
  fromWallet?: string;
  fromWalletId?: string;
  toWallet?: string;
  toWalletId?: string;
  createdBy?: string;
  createdAt?: string;
  createdByPosition?: string;
  editHistory: TransactionEdit[];
  hasReceipt?: boolean;
  /** Why an officer flagged it. The printed report shows this as a footnote. */
  flag?: string;
  note?: string;
  collectionId?: string;
  collectionMemberId?: string;
  void?: TransactionVoid;
};

export function formatTransactionAmount(type: Transaction["type"], amount: number): string {
  const sign = type === "transfer" ? "⇄" : type === "income" ? "+" : "-";
  return `${sign} ₱${formatAmount(amount)}`;
}

/** How many edits the database counts when it checks that a void is not based on old data. Note edits are kept apart there. */
export function voidEditCount(transaction: Transaction): number {
  return transaction.editHistory.filter((edit) => edit.kind !== "note").length;
}

export function transactionHistoryEntries(transaction: Transaction): TransactionEdit[] {
  if (transaction.editHistory.length === 0) {
    return [];
  }

  return [
    { description: "Initial amount", amount: transaction.initialAmount, createdAt: undefined },
    ...transaction.editHistory.map((edit, index) => {
      const previousAmount = index === 0
        ? transaction.initialAmount
        : transaction.editHistory[index - 1].amount;
      return { ...edit, amount: (Math.round(edit.amount * 100) - Math.round(previousAmount * 100)) / 100 };
    }),
  ];
}

export function formatHistoryAmount(amount: number, initial: boolean): string {
  const sign = initial ? "" : amount > 0 ? "+ " : amount < 0 ? "- " : "";
  return `${sign}₱${formatAmount(Math.abs(amount))}`;
}

export const RECEIPT_LINK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;

export function renderTransactionHistory(transaction: Transaction): string {
  const entries = transactionHistoryEntries(transaction);
  if (entries.length === 0) return "";

  return `
    <span class="tx-item__history-line" aria-hidden="true"></span>
    <details class="tx-item__history-dropdown">
      <summary>
        <span>History</span>
        <span class="tx-item__history-count">${entries.length}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </summary>
      <div class="tx-item__history-entries">
        ${entries
          .map(
            (entry, index) => `
              <div class="tx-item__history-entry">
                <span class="tx-item__history-description">
                  ${escapeHtml(entry.description)}
                  ${entry.createdAt ? `<small>${new Date(entry.createdAt).toLocaleString()}</small>` : ""}
                  ${entry.createdByPosition ? `<small>By ${escapeHtml(entry.createdByPosition)}</small>` : ""}
                </span>
                ${entry.kind === "receipt"
                  ? entry.receiptVersionId ? `<button type="button" class="tx-receipt-button" data-receipt-action="view" data-transaction-id="${escapeHtml(transaction.id)}" data-receipt-version-id="${escapeHtml(entry.receiptVersionId)}">${RECEIPT_LINK_ICON}<span>View receipt</span></button>` : ""
                  : entry.kind === "title"
                  ? `<span class="tx-item__history-category">Renamed to ${escapeHtml(entry.titleValue ?? "")}</span>`
                  : entry.kind === "date"
                  ? `<span class="tx-item__history-category">Dated ${escapeHtml(entry.dateValue ? formatDateLabel(entry.dateValue) : "")}</span>`
                  : entry.kind === "note"
                  ? `<span class="tx-item__history-note">${entry.noteValue ? escapeHtml(entry.noteValue) : "Note removed"}</span>`
                  : entry.kind === "category"
                  ? `<span class="tx-item__history-category">${entry.category ? escapeHtml(entry.category) : "Category removed"}</span>`
                  : `<span class="tx-item__history-amount ${transaction.type}">${formatHistoryAmount(entry.amount, index === 0)}</span>`}
              </div>
            `,
          )
          .join("")}
      </div>
    </details>
  `;
}

export function renderTransactionVoid(transaction: Transaction): string {
  const entry = transaction.void;
  if (!entry) return "";
  return `
    <div class="tx-item__void-details">
      <strong>Void reason</strong>
      <span>${escapeHtml(entry.reason)}</span>
      <small>Voided by ${escapeHtml(entry.createdByPosition)} &middot; ${escapeHtml(new Date(entry.createdAt).toLocaleString())}</small>
    </div>
  `;
}
