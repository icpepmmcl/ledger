import type { Wallet } from "./accounts.ts";
import type { Collection } from "./collections.ts";
import { buildReport, renderReport } from "./financial-report.ts";
import { recordsCsv, transactionsBetween } from "./records-export.ts";
import { asset } from "./shared-ui.ts";
import type { Transaction } from "./transaction-history.ts";

// Planned for Phase 3 and not shown yet. To turn it on, add the button, the modal and setupRecords to the dashboard.
export type RecordsData = { wallets: readonly Wallet[]; transactions: readonly Transaction[]; collections: readonly Collection[] };

export function renderRecordsButton(): string {
  return `<button class="tx-collapse-toggle" type="button" id="records-open" title="Download records or print a report">
                <svg class="tx-collapse-toggle__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>
                <span class="tx-collapse-toggle__label">Records</span>
              </button>`;
}

export function renderRecordsModal(): string {
  return `<dialog class="edit-modal" id="records-modal" aria-labelledby="records-title">
          <div class="edit-modal__header"><h2 id="records-title">Records</h2><button class="edit-modal__close" type="button" aria-label="Close records">×</button></div>
          <div class="account-form">
            <div class="records__dates">
              <div class="account-form__field"><label for="records-from">From</label><input id="records-from" type="date" required /></div>
              <div class="account-form__field"><label for="records-to">To</label><input id="records-to" type="date" required /></div>
            </div>
            <p class="account-form__hint"><strong>Download</strong> saves a spreadsheet that lists every transaction in these dates and opens in Excel or Google Sheets. It includes people's names, so share it with care. <strong>Print report</strong> makes a summary to print or save as PDF.</p>
            <p class="account-form__error" role="alert" hidden></p>
            <div class="receipt-preview__actions">
              <button class="button receipt-preview__rotate" type="button" id="records-print">Print report</button>
              <button class="button button--primary" type="button" id="records-download">Download</button>
            </div>
          </div>
        </dialog>`;
}

async function printReport(html: string, title: string): Promise<void> {
  document.querySelector(".print-report")?.remove();
  const page = document.createElement("section");
  page.className = "print-report";
  page.innerHTML = html;
  document.body.append(page);
  // The logo must be ready before the print window opens; without it the report is still complete.
  await page.querySelector("img")?.decode().catch(() => undefined);
  if (!page.isConnected) return;
  // Browsers suggest the page title as the PDF's filename.
  const previousTitle = document.title;
  document.title = title;
  window.addEventListener("afterprint", () => {
    page.remove();
    document.title = previousTitle;
  }, { once: true });
  window.print();
}

export function setupRecords(root: HTMLElement, data: () => RecordsData, today: () => string): void {
  const modal = root.querySelector<HTMLDialogElement>("#records-modal")!;
  const from = modal.querySelector<HTMLInputElement>("#records-from")!;
  const to = modal.querySelector<HTMLInputElement>("#records-to")!;
  const error = modal.querySelector<HTMLElement>(".account-form__error")!;
  root.querySelector("#records-open")!.addEventListener("click", () => {
    const first = data().transactions.reduce((earliest, entry) => entry.date < earliest ? entry.date : earliest, today());
    for (const input of [from, to]) {
      input.min = first;
      input.max = today();
    }
    from.value = first;
    to.value = today();
    error.hidden = true;
    modal.showModal();
  });
  modal.querySelector(".edit-modal__close")!.addEventListener("click", () => modal.close());
  modal.addEventListener("click", (event) => {
    if (event.target === modal) modal.close();
  });
  modal.addEventListener("input", () => { error.hidden = true; });
  const range = (): { from: string; to: string } | null => {
    if (from.value && to.value && from.value <= to.value) return { from: from.value, to: to.value };
    error.textContent = "Choose a From date that is on or before the To date.";
    error.hidden = false;
    return null;
  };
  modal.querySelector("#records-download")!.addEventListener("click", () => {
    const dates = range();
    if (!dates) return;
    const { transactions, collections } = data();
    const url = URL.createObjectURL(new Blob([recordsCsv(transactionsBetween(transactions, dates.from, dates.to), collections)],
      { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `ledger-records-${dates.from}-to-${dates.to}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  modal.querySelector("#records-print")!.addEventListener("click", () => {
    const dates = range();
    if (!dates) return;
    const { wallets, transactions, collections } = data();
    void printReport(renderReport(buildReport(wallets, transactions, collections, dates.from, dates.to), today(), asset("assets/logo_cut_mono.png")),
      `ledger-report-${dates.from}-to-${dates.to}`);
  });
}
