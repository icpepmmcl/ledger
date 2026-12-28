import { escapeHtml } from "./accounts.ts";
import { animateDisclosures, isEmptySpace, setDisclosures } from "./disclosure.ts";
import { formatAmount } from "./money.ts";
import type { PublicLedger, PublicTransaction } from "./public-ledger-data.ts";
import { renderFigures } from "./collections.ts";
import { formatDateLabel, ledgerToday, monthDates, monthIndex, monthLabel } from "./transaction-calendar.ts";
import { formatTransactionAmount } from "./transaction-history.ts";

const CONTACT_URL = "https://www.facebook.com/icpepmmcl";
const FILTERS = [["all", "All"], ["income", "Income"], ["expense", "Expense"], ["transfer", "Transfer"]] as const;
const CHEVRON = '<svg class="tx-date-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

const peso = (value: number): string => `₱${formatAmount(value)}`;
const monthOf = (date: string): number => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

// A collection's box shows what came in less the expenses linked to it.
function groupNet(transactions: readonly PublicTransaction[]): string {
  const net = (Math.round(sum(transactions) * 100) - 2 * Math.round(sum(transactions, "expense") * 100)) / 100;
  return `${net < 0 ? "−" : ""}${peso(Math.abs(net))}`;
}

function sum(transactions: readonly PublicTransaction[], type?: PublicTransaction["type"]): number {
  return transactions.reduce((total, t) => total + (t.voided || (type && t.type !== type) ? 0 : Math.round(t.amount * 100)), 0) / 100;
}

// The category element in the main line is what turns the dot red.
function renderRow(t: PublicTransaction): string {
  return `
    <div class="tx-item-shell${t.voided ? " tx-item-shell--voided" : ""}">
      <details class="tx-item tx-item--entering">
        <summary class="tx-item__top">
          <div class="tx-item__main">
            ${t.category ? `<span class="tx-item__category">${escapeHtml(t.category)}</span>` : ""}
            <p class="tx-item__desc">${escapeHtml(t.title)}</p>
          </div>
          <div class="tx-item__details"><p class="tx-item__amount ${t.type}">${formatTransactionAmount(t.type, t.amount)}</p></div>
        </summary>
        <dl class="public-row">
          ${t.category ? `<div><dt>Category</dt><dd>${escapeHtml(t.category)}</dd></div>` : ""}
          ${t.collection ? `<div><dt>Collection</dt><dd>${escapeHtml(t.collection)}</dd></div>` : ""}
          <div><dt>Reference</dt><dd class="public-row__code">${escapeHtml(t.id)}</dd></div>
          <div><dt>Receipt</dt><dd><a href="${CONTACT_URL}" target="_blank" rel="noopener noreferrer">Contact us</a> and quote the reference</dd></div>
        </dl>
      </details>
    </div>`;
}

const todayKey = (): string => {
  const today = ledgerToday();
  return monthDates(monthIndex(today), today)[0];
};

function renderDate(date: string, transactions: readonly PublicTransaction[]): string {
  const runs: PublicTransaction[][] = [];
  for (const t of transactions) {
    const last = runs.at(-1);
    if (t.collection && last?.[0].collection === t.collection) last.push(t);
    else runs.push([t]);
  }
  return `
    <details class="tx-date-section" open>
      <summary class="tx-date-header">
        <span class="tx-date-heading">${date === todayKey() ? '<span class="tx-date-today">Today</span>' : ""}<span class="tx-date-title">${formatDateLabel(date)}</span></span>
        <span class="tx-date-line"></span>
        <span class="tx-date-meta"><span class="tx-date-count">${transactions.length} item${transactions.length === 1 ? "" : "s"}</span>${CHEVRON}</span>
      </summary>
      <div class="tx-date-content">
        ${runs.map((run) => !run[0].collection ? run.map(renderRow).join("") : `
          <div class="tx-group" role="group" aria-label="${escapeHtml(run[0].collection!)} collection">
            <div class="tx-group__header">
              <span class="tx-group__title">In ${escapeHtml(run[0].collection!)} collection</span>
              <span class="tx-group__summary"><span class="tx-group__total">${groupNet(run)}</span></span>
            </div>
            <div class="tx-group__body">${run.map(renderRow).join("")}</div>
          </div>`).join("")}
      </div>
    </details>`;
}

function renderCollectionCard({ title, total, spent, returned, target }: PublicLedger["collections"][number]): string {
  const counted = (Math.round(total * 100) - Math.round(returned * 100)) / 100;
  const over = target === null ? 0 : (Math.round(counted * 100) - Math.round(target * 100)) / 100;
  return `
    <article class="collection-card">
      <div class="collection-card__status"><span>${target !== null && over >= 0 ? "Goal reached" : "Ongoing"}</span></div>
      <div class="collection-card__header"><h3>${escapeHtml(title)}</h3></div>
      ${renderFigures(total, spent)}
      <div class="collection-card__target">${target ? `<div class="collection-card__progress" role="progressbar" aria-label="${escapeHtml(title)} progress" aria-valuemin="0" aria-valuemax="${target}" aria-valuenow="${Math.min(counted, target)}"><span style="width: ${Math.min(100, counted / target * 100)}%"></span></div>
      <p class="collection-card__remaining">${over > 0 ? `${peso(over)} above goal` : `${peso(-over || 0)} needed`} · Goal ${peso(target)}</p>` : ""}</div>
    </article>`;
}

// Collections, then one month of transactions, both view only.
export function renderPublicActivity(container: HTMLElement, data: PublicLedger): void {
  const current = monthIndex(ledgerToday());
  const oldest = Math.min(current, ...data.transactions.map((t) => monthOf(t.date)));
  let month = current;
  let filter: string = "all";

  container.innerHTML = `
    ${data.collections.length ? `<div class="collections__list">${data.collections.map(renderCollectionCard).join("")}</div>` : ""}
    <section class="public-transactions" aria-label="Transactions">
      <div class="public-toolbar">
        <div class="public-filters">${FILTERS.map(([value, label]) => `<button type="button" class="filter-chip${value === filter ? " active" : ""}" data-filter="${value}" aria-pressed="${value === filter}">${label}</button>`).join("")}</div>
        <nav class="tx-pagination" aria-label="Transaction month">
          <button type="button" data-month="1" aria-label="Newer month">‹</button>
          <span data-public="month" aria-live="polite"></span>
          <button type="button" data-month="-1" aria-label="Older month">›</button>
        </nav>
      </div>
      <div class="transactions__list" data-density="compact" data-public="list"></div>
    </section>`;

  const part = (name: string): HTMLElement => container.querySelector<HTMLElement>(`[data-public="${name}"]`)!;
  const update = (): void => {
    const inMonth = data.transactions.filter((t) => monthOf(t.date) === month);
    const shown = inMonth.filter((t) => filter === "all" || t.type === filter);
    const dates = [...new Set(shown.map((t) => t.date))].sort().reverse();
    part("month").textContent = monthLabel(month);
    part("list").innerHTML = dates.length
      ? dates.map((date) => renderDate(date, shown.filter((t) => t.date === date).reverse())).join("")
      : `<div class="empty-state"><p class="empty-state__title">No transactions</p><p class="empty-state__hint">Nothing to show for ${monthLabel(month)}.</p></div>`;
    container.querySelector<HTMLButtonElement>('[data-month="1"]')!.disabled = month >= current;
    container.querySelector<HTMLButtonElement>('[data-month="-1"]')!.disabled = month <= oldest;
  };

  container.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>("button[data-filter], button[data-month]");
    if (!button) return;
    if (button.dataset.month) month += Number(button.dataset.month);
    else {
      filter = button.dataset.filter!;
      container.querySelectorAll<HTMLButtonElement>("button[data-filter]").forEach((chip) => {
        chip.classList.toggle("active", chip === button);
        chip.setAttribute("aria-pressed", String(chip === button));
      });
    }
    update();
  });
  animateDisclosures(container);
  // A click or tap on empty space anywhere on the page closes the open rows.
  container.closest(".public-ledger")?.addEventListener("click", (event) => {
    if (!isEmptySpace(event.target) || (event.target as Element).closest(".tx-item-shell")) return;
    setDisclosures([...container.querySelectorAll<HTMLDetailsElement>("details.tx-item[open]:not([data-closing])")], false);
  });
  update();
}
