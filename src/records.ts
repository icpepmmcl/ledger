import { escapeHtml, type Wallet } from "./accounts.ts";
import type { Collection } from "./collections.ts";
import { buildReport, printReport, renderReport } from "./financial-report.ts";
import { recordsCsv, transactionsBetween } from "./records-export.ts";
import { formatAmount } from "./money.ts";
import { showToast } from "./notifications.ts";
import { showProgress } from "./progress-overlay.ts";
import { receiptEntries } from "./report-appendix.ts";
import { saveImage, savePdf } from "./report-export.ts";
import { asset } from "./shared-ui.ts";
import { longDate } from "./transaction-calendar.ts";
import type { Transaction } from "./transaction-history.ts";

export type RecordsData = { wallets: readonly Wallet[]; transactions: readonly Transaction[]; collections: readonly Collection[] };

export function renderRecordsButton(): string {
  return `<button class="tx-collapse-toggle" type="button" id="records-open" title="Print a report or download the records">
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
            <div class="account-form__field"><label for="records-by">Prepared by <span class="form-optional">optional</span></label><input id="records-by" maxlength="100" placeholder="Names of the finance team" autocomplete="off" /></div>
            <div class="account-form__field"><label for="records-note">Note on the report <span class="form-optional">optional</span></label><textarea id="records-note" rows="2" maxlength="200" placeholder="e.g. Please settle all balances before December 11"></textarea></div>
            <fieldset class="records__group">
              <legend>Money on hand <span class="form-optional">optional</span></legend>
              <p class="account-form__hint">Type what you counted in each wallet. Leave one empty to use the ledger balance.</p>
              <div class="records__counts" id="records-counts"></div>
            </fieldset>
            <p class="account-form__hint" id="records-flagged"></p>
            <label class="records__check"><input id="records-audited" type="checkbox" /> Already audited</label>
            <p class="account-form__hint"><strong>Save report</strong> makes a one-page summary as a picture, or as a PDF with the receipts attached. <strong>Download CSV</strong> saves every transaction in these dates, including people's names, so keep that file private.</p>
            <p class="account-form__error" role="alert" hidden></p>
            <div class="receipt-preview__actions">
              <button class="button receipt-preview__rotate" type="button" id="records-download">Download CSV</button>
              <div class="records__save">
                <button class="button button--primary" type="button" id="records-save" aria-haspopup="menu" aria-expanded="false" aria-controls="records-menu">Save report</button>
                <div class="records__menu" id="records-menu" role="menu" hidden>
                  <button type="button" role="menuitem" data-save="image">Image (PNG)<small>For posting and group chats</small></button>
                  <button type="button" role="menuitem" data-save="pdf">PDF document<small>With receipts. Share with care</small></button>
                </div>
              </div>
            </div>
          </div>
        </dialog>`;
}

export function setupRecords(
  root: HTMLElement,
  data: () => RecordsData,
  today: () => string,
  /** Fetches a transaction's receipt, or null where receipts are not available. */
  receipt: ((transaction: Transaction) => Promise<Blob>) | null,
): void {
  const modal = root.querySelector<HTMLDialogElement>("#records-modal")!;
  const from = modal.querySelector<HTMLInputElement>("#records-from")!;
  const to = modal.querySelector<HTMLInputElement>("#records-to")!;
  const error = modal.querySelector<HTMLElement>(".account-form__error")!;
  const counts = modal.querySelector<HTMLElement>("#records-counts")!;
  const flagged = modal.querySelector<HTMLElement>("#records-flagged")!;
  const counted = new Map<string, string>();
  // Balances and flags both depend on the dates.
  const refresh = (): void => {
    const { wallets, transactions, collections } = data();
    const balances = buildReport(wallets, transactions, collections, from.value, to.value).wallets;
    counts.innerHTML = balances
      .filter((wallet) => wallet.closing !== 0 || !wallets.find((entry) => entry.id === wallet.id)?.inactive)
      .map((wallet, index) => `<div class="account-form__field"><label for="records-count-${index}">${escapeHtml(wallet.label)}</label>
        <input id="records-count-${index}" data-wallet="${escapeHtml(wallet.id)}" type="number" min="0" step="0.01" inputmode="decimal"
          placeholder="PHP ${formatAmount(wallet.closing / 100)}" value="${escapeHtml(counted.get(wallet.id) ?? "")}" /></div>`).join("");
    const flags = transactionsBetween(transactions, from.value, to.value).filter((entry) => !entry.void && entry.flag).length;
    flagged.textContent = flags ? `${flags} flagged ${flags === 1 ? "transaction is" : "transactions are"} footnoted on the report.` : "";
  };
  counts.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    counted.set(input.dataset.wallet!, input.value);
  });
  from.addEventListener("change", refresh);
  to.addEventListener("change", refresh);
  root.querySelector("#records-open")!.addEventListener("click", () => {
    const first = data().transactions.reduce((earliest, entry) => entry.date < earliest ? entry.date : earliest, today());
    for (const input of [from, to]) {
      input.min = first;
      input.max = today();
    }
    from.value = first;
    to.value = today();
    error.hidden = true;
    counted.clear();
    refresh();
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
  const saveButton = modal.querySelector<HTMLButtonElement>("#records-save")!;
  const menu = modal.querySelector<HTMLElement>("#records-menu")!;
  const showMenu = (open: boolean): void => {
    menu.hidden = !open;
    saveButton.setAttribute("aria-expanded", String(open));
  };
  saveButton.addEventListener("click", () => {
    showMenu(menu.hidden);
    if (!menu.hidden) menu.querySelector("button")!.focus();
  });
  modal.addEventListener("click", (event) => {
    if (event.target instanceof Element && !event.target.closest(".records__save")) showMenu(false);
  });
  modal.addEventListener("close", () => showMenu(false));
  // Escape closes the menu first, and the dialog only after that.
  modal.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || menu.hidden) return;
    event.preventDefault();
    showMenu(false);
    saveButton.focus();
  });
  menu.addEventListener("click", (event) => {
    const choice = (event.target as Element).closest<HTMLButtonElement>("[data-save]")?.dataset.save;
    if (!choice) return;
    showMenu(false);
    const dates = range();
    if (!dates) return;
    const { wallets, transactions, collections } = data();
    const value = (id: string): string => modal.querySelector<HTMLInputElement>(id)!.value;
    // The time only means something while the last day is still going.
    const time = dates.to === today() ? `${new Date().toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} | ` : "";
    const amounts = new Map<string, number>();
    for (const input of counts.querySelectorAll<HTMLInputElement>("input")) {
      if (!input.validity.valid) {
        error.textContent = "Counted amounts must be zero or more, with at most two decimal places.";
        error.hidden = false;
        input.focus();
        return;
      }
      if (input.value) amounts.set(input.dataset.wallet!, Math.round(Number(input.value) * 100));
    }
    const report = buildReport(wallets, transactions, collections, dates.from, dates.to);
    const reportDetails = {
      counted: amounts,
      asOf: time + longDate(dates.to),
      preparedBy: value("#records-by"),
      note: value("#records-note"),
      audited: modal.querySelector<HTMLInputElement>("#records-audited")!.checked,
    };
    const assets = { qr: asset("assets/ledger-qr.svg"), watermark: asset("assets/logo_cut_red.png") };
    // The image is one tall picture; the PDF and the print window use square pages.
    const html = renderReport(report, reportDetails, assets);
    const name = `financial-status-${dates.to}`;
    const entries = receipt ? receiptEntries(transactions, dates.from, dates.to) : [];
    modal.close();
    const overlay = showProgress(choice === "pdf" ? "Preparing PDF…" : "Preparing image…");
    const saving = choice === "pdf"
      ? savePdf(html, name, { entries, load: receipt! }, overlay.detail)
      : saveImage(renderReport(report, reportDetails, assets, true), name).then(() => 0);
    void saving
      .then((missing) => {
        overlay.close();
        if (missing) showToast(`Saved, but ${missing} ${missing === 1 ? "receipt" : "receipts"} could not be loaded. The PDF says which.`, "error");
      })
      .catch(async (failure: unknown) => {
        console.error("Could not save the report.", failure);
        overlay.close();
        showToast("Could not create the file. Use the print window to save the report, without receipts.", "error");
        await printReport(html, name);
      });
  });
}
