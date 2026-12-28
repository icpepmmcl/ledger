import { escapeHtml } from "./accounts.ts";
import { formatAmount } from "./money.ts";
import { longDate } from "./transaction-calendar.ts";
import type { Transaction } from "./transaction-history.ts";

export const RECEIPTS_PER_PAGE = 2;

/** The receipts to attach: every entry in the period that has one and still counts, oldest first. */
export function receiptEntries(transactions: readonly Transaction[], from: string, to: string): Transaction[] {
  return transactions.filter((entry) => entry.hasReceipt && !entry.void && entry.date >= from && entry.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** One page of receipts. An entry without an image says so, so that nothing goes missing quietly. */
export function renderAppendixPage(
  entries: readonly { transaction: Transaction; image: string | null }[],
  page: number,
  pages: number,
): string {
  return `
    <article class="print-report__page print-report__page--appendix">
      <header>
        <h1>Appendix: Receipts</h1>
        <p>Page ${page} of ${pages}</p>
      </header>
      ${entries.map(({ transaction, image }) => `
        <section class="print-report__receipt">
          <h3>${escapeHtml(transaction.description)}</h3>
          <p><strong>PHP ${formatAmount(transaction.amount)}</strong> · ${transaction.type[0].toUpperCase() + transaction.type.slice(1)} · ${longDate(transaction.date)}</p>
          ${transaction.flag ? `<p class="print-report__receipt-flag">Flagged: ${escapeHtml(transaction.flag)}</p>` : ""}
          <div>${image ? `<img src="${escapeHtml(image)}" alt="" />` : "<p>The receipt could not be loaded. Open it in the ledger.</p>"}</div>
          <p class="print-report__receipt-id">${escapeHtml(transaction.id)}</p>
        </section>`).join("")}
    </article>`;
}
