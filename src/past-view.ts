import type { LedgerSnapshot } from "./ledger-api.ts";
import { longDate } from "./transaction-calendar.ts";
import { toCents, walletChanges } from "./wallet-history.ts";

// The ledger at the end of a past day, by transaction date. Later corrections and voids still apply. Nothing in it can be changed.
export function snapshotAsOf(snapshot: LedgerSnapshot, date: string): LedgerSnapshot {
  const transactions = snapshot.transactions.filter((entry) => entry.date <= date);
  const later = new Map<string, number>();
  for (const change of snapshot.transactions.filter((entry) => entry.date > date).flatMap(walletChanges)) {
    later.set(change.walletId, (later.get(change.walletId) ?? 0) + change.cents);
  }
  const used = new Set(transactions.flatMap(walletChanges).map((change) => change.walletId));
  const linked = new Set(transactions.map((entry) => entry.collectionId));
  return {
    ...snapshot,
    canWrite: false,
    transactions,
    // Starting from today's balance and undoing what came later. A wallet closed since then still shows the money it held.
    wallets: snapshot.wallets.flatMap(({ inactive, ...wallet }) => {
      const cents = toCents(wallet.balance) - (later.get(wallet.id) ?? 0);
      if (cents === 0 && !used.has(wallet.id)) return [];
      return [{ ...wallet, balance: cents / 100, ...(inactive && cents === 0 ? { inactive } : {}) }];
    }),
    // A collection has no start date, so it appears from its first transaction.
    ...(snapshot.collections ? { collections: snapshot.collections.filter((collection) => linked.has(collection.id)) } : {}),
  };
}

export function renderPastButton(date: string | null): string {
  return `<button class="tx-collapse-toggle" type="button" id="past-open" aria-haspopup="dialog" title="See the dashboard as it was on a past date">
                <svg class="tx-collapse-toggle__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5"/><path d="M12 7.5V12l3 2"/></svg>
                <span class="tx-collapse-toggle__label">${date ? "Change date" : "Past date"}</span>
              </button>`;
}

export function renderPastBar(date: string | null): string {
  return date ? `<div class="past-bar" id="past-bar" role="status">
          <span>Viewing <strong>${longDate(date)}</strong></span>
          <button class="button button--primary" type="button" id="past-exit">Back to today</button>
        </div>` : "";
}

export function renderPastModal(): string {
  return `<dialog class="edit-modal" id="past-modal" aria-labelledby="past-title">
          <div class="edit-modal__header"><h2 id="past-title">View a past date</h2><button class="edit-modal__close" type="button" aria-label="Close past date">×</button></div>
          <form class="account-form" id="past-form" novalidate>
            <div class="account-form__field"><label for="past-date">Date</label><input id="past-date" type="date" required /></div>
            <p class="account-form__hint">Shows the balances, collections and transactions at the end of that day. Later corrections are included. You can only look, not edit.</p>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">View this date</button>
          </form>
        </dialog>`;
}

type PastViewOptions = {
  date: string | null;
  earliest: () => string;
  today: () => string;
  /** A past date, or null for today. */
  show: (date: string | null) => void;
};

export function setupPastView(root: HTMLElement, options: PastViewOptions): void {
  const modal = root.querySelector<HTMLDialogElement>("#past-modal")!;
  const input = modal.querySelector<HTMLInputElement>("#past-date")!;
  const error = modal.querySelector<HTMLElement>(".account-form__error")!;
  root.querySelector("#past-open")!.addEventListener("click", () => {
    input.min = options.earliest();
    input.max = options.today();
    input.value = options.date ?? options.today();
    error.hidden = true;
    modal.showModal();
  });
  modal.querySelector(".edit-modal__close")!.addEventListener("click", () => modal.close());
  modal.addEventListener("click", (event) => {
    if (event.target === modal) modal.close();
  });
  input.addEventListener("input", () => { error.hidden = true; });
  modal.querySelector("#past-form")!.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!input.value || input.value < input.min || input.value > input.max) {
      error.textContent = `Choose a date from ${longDate(input.min)} to ${longDate(input.max)}.`;
      error.hidden = false;
      return;
    }
    modal.close();
    options.show(input.value === options.today() ? null : input.value);
  });
  root.querySelector("#past-exit")?.addEventListener("click", () => options.show(null));
}
