import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { readSupabaseConfig } from "./supabase-config";
import { formatTransactionAmount, renderTransactionHistory, type Transaction } from "./transaction-history";
import { firstAvailableMonth, monthDates, monthIndex, monthLabel, rangeDates } from "./transaction-calendar";
import { availableAccountPositions, createAccount, escapeHtml, visibleAccountPositions, ZERO_BALANCE_ERROR, type Wallet } from "./accounts";
import { createInitialBalanceTransactions, createTransaction, expenseTransactionWallets, transactionCategories, transactionWallets } from "./transactions";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("The app container is missing.");
}

document.documentElement.dataset.theme =
  "light";

const GRADIENT_URL =
  "https://backgrounds.supply/gradient-lab/embed#s=eyJtIjoiaGFsZnRvbmUiLCJjIjpbIiNmZjkxMDAiLCIjMDAwMDAwIiwiIzFkMDAwMCIsIiM1NjAyMDIiLCIjOTAwMDAwIiwiI2IxMDAwMCIsIiM3OTAwMDAiLCIjMDAwMDAwIl0sIm8iOltbMC4wNjksMC4wNzhdLFswLjAwMiwtMC4xNThdLFstMC4wNjQsLTAuMDY5XSxbLTAuMDQ2LDAuMDc2XSxbLTAuMDAyLDAuMTk0XSxbMC4wMTIsLTAuMDFdLFswLDBdLFswLDBdXSwibiI6NiwiYiI6MS4wMiwiayI6MS4wMiwicyI6MS4wMiwiZyI6MC4yNSwicCI6eyJ1X2RvdERlbnNpdHkiOjgwLCJ1X2RvdFNjYWxlIjowLjQsInVfem9vbSI6MS40LCJ1X3NwZWVkIjowLjE4LCJ1X3dhcnAiOjAuMjA1LCJ1X2ludmVydCI6MH0sInYiOjIsInBsIjp7InMiOiJva2xhYiIsInQiOlswLDAuMjYsMC4zOTgsMC42ODMsMC43OTMsMV19LCJmeCI6eyJncyI6MS41LCJnciI6MC43NSwiZ3QiOiJmaWxtIiwidmciOjEsInZzIjowLjE0LCJ2ZiI6MC43MiwiZHQiOnRydWUsImRsIjo4LCJkcCI6dHJ1ZSwiZGMiOjJ9fQ";

function renderTransactionPicker(id: string, label: string, options: { value: string; label: string }[]): string {
  return `
    <div class="account-position" id="${id}-picker">
      <button class="account-position__toggle" id="${id}" type="button" role="combobox"
        aria-labelledby="${id}-label ${id}-value" aria-controls="${id}-list"
        aria-haspopup="listbox" aria-expanded="false" aria-required="true">
        <span id="${id}-value">${escapeHtml(label)}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="account-position__list" id="${id}-list" role="listbox" aria-labelledby="${id}-label" hidden>
        ${options.map((option, index) => `<div class="account-position__option" id="${id}-option-${index}" role="option" aria-selected="false" data-value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</div>`).join("")}
      </div>
    </div>`;
}

function setupTransactionPicker(root: HTMLElement, id: string, placeholder: string, onChange?: () => void): {
  value: () => string;
  setValue: (value: string) => void;
  exclude: (value: string) => void;
  filter: (predicate: (value: string) => boolean) => void;
  close: () => void;
  focus: () => void;
} {
  const picker = root.querySelector<HTMLElement>(`#${id}-picker`)!;
  const button = root.querySelector<HTMLButtonElement>(`#${id}`)!;
  const value = root.querySelector<HTMLElement>(`#${id}-value`)!;
  const list = root.querySelector<HTMLElement>(`#${id}-list`)!;
  const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const visibleOptions = (): HTMLElement[] => options.filter((option) => !option.hidden);
  let selected = "";
  let active = 0;
  let search = "";
  let lastKeyTime = 0;
  let excluded = "";
  let filterOption: (value: string) => boolean = () => true;
  const updateOptions = (): void => {
    options.forEach((option) => {
      option.hidden = option.dataset.value === excluded || !filterOption(option.dataset.value ?? "");
    });
    if (selected && options.find((option) => option.dataset.value === selected)?.hidden) setValue("");
    close();
  };
  const setActive = (index: number): void => {
    const visible = visibleOptions();
    if (visible.length === 0) return;
    active = Math.max(0, Math.min(index, visible.length - 1));
    options.forEach((option) => option.classList.toggle("is-active", option === visible[active]));
    button.setAttribute("aria-activedescendant", visible[active].id);
    visible[active].scrollIntoView({ block: "nearest" });
  };
  const close = (): void => {
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
  };
  const open = (): void => {
    const visible = visibleOptions();
    if (!visible.length) return;
    list.hidden = false;
    button.setAttribute("aria-expanded", "true");
    setActive(Math.max(0, visible.findIndex((option) => option.dataset.value === selected)));
  };
  const setValue = (next: string): void => {
    selected = next;
    const option = options.find((item) => item.dataset.value === next);
    value.textContent = option?.textContent ?? placeholder;
    options.forEach((item) => item.setAttribute("aria-selected", String(item === option)));
    button.removeAttribute("aria-invalid");
    close();
  };
  const choose = (index: number): void => {
    const option = visibleOptions()[index];
    if (!option) return;
    setValue(option.dataset.value ?? "");
    onChange?.();
    button.dispatchEvent(new Event("input", { bubbles: true }));
    button.focus();
  };
  button.addEventListener("click", () => list.hidden ? open() : close());
  button.addEventListener("keydown", (event) => {
    if (event.key === "Tab") close();
    else if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) {
        open();
        if (!selected && event.key === "ArrowUp") setActive(visibleOptions().length - 1);
      } else setActive(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (!list.hidden && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : visibleOptions().length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (list.hidden) open();
      else choose(active);
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      search = (now - lastKeyTime > 700 ? "" : search) + event.key.toLocaleLowerCase();
      lastKeyTime = now;
      const index = visibleOptions().findIndex((option) => option.textContent?.toLocaleLowerCase().startsWith(search));
      if (index >= 0) {
        if (list.hidden) open();
        setActive(index);
      }
    }
  });
  list.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest<HTMLElement>("[role=option]");
    if (option) choose(visibleOptions().indexOf(option));
  });
  root.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Node && !picker.contains(event.target)) close();
  });
  const exclude = (value: string): void => {
    excluded = value;
    updateOptions();
  };
  const filter = (predicate: (value: string) => boolean): void => {
    filterOption = predicate;
    updateOptions();
  };
  return { value: () => selected, setValue, exclude, filter, close, focus: () => button.focus() };
}

function openEditModal(card: HTMLElement): void {
  const modal = document.querySelector<HTMLDialogElement>("#edit-modal");
  if (!modal) {
    throw new Error("The edit modal is missing.");
  }

  const title = modal.querySelector<HTMLElement>("#edit-modal-title");
  const description = card.closest(".tx-item")?.getAttribute("aria-label")?.split(". Drag left")[0];
  if (title && description) {
    title.textContent = `Edit ${description}`;
  }

  if (typeof modal.showModal === "function") {
    modal.showModal();
  } else {
    modal.setAttribute("open", "");
  }
}

class LedgerApp {
  private session: Session | null = null;
  private message: string | null = null;
  private view: "signin" | "login" | "dashboard" = "signin";
  private wallets: Wallet[] = [];
  private transactions: Transaction[] = [];
  private cleanupDashboard: (() => void) | null = null;

  constructor(
    private readonly root: HTMLDivElement,
    private readonly client: SupabaseClient,
  ) {}

  private ready = false;

  async start(): Promise<void> {
    this.client.auth.onAuthStateChange((_event, session) => {
      queueMicrotask(() => this.handleSessionChange(session));
    });

    const { data, error } = await this.client.auth.getSession();
    this.session = error ? null : data.session;
    this.setView(this.session ? "dashboard" : "signin");
    this.ready = true;
  }

  private handleSessionChange(session: Session | null): void {
    if (!this.ready || this.session?.user.id === session?.user.id) {
      return;
    }

    this.session = session;
    this.wallets = [];
    this.transactions = [];
    this.message = null;

    if (session) {
      void transitionWithLoader(() => this.setView("dashboard"));
    } else {
      void transitionWithLoader(() => this.setView("login"));
    }
  }

  private setView(view: "signin" | "login" | "dashboard"): void {
    this.view = view;
    this.render();
  }

  private render(): void {
    this.cleanupDashboard?.();
    this.cleanupDashboard = null;
    if (this.view === "signin") {
      renderSignInGate(this.root, null, () => this.setView("login"));
      return;
    }

    if (this.view === "login") {
      renderLogin(this.root, this.client, this.message);
      return;
    }

    this.renderDashboard();
  }

  private renderDashboard(initialDate?: string): void {
    document.documentElement.classList.remove("login-active");
    const grandTotal = this.wallets.reduce((sum, w) => sum + w.balance, 0);
    const positions = [...new Set(this.wallets.map((w) => w.position))];
    const visiblePositions = visibleAccountPositions(this.wallets);
    const availablePositions = availableAccountPositions(this.wallets);
    const transactionsByDate = this.transactions.reduce((acc, transaction) => {
        (acc[transaction.date] = acc[transaction.date] || []).push(transaction);
        return acc;
      }, {} as Record<string, Transaction[]>);
    const today = new Date();
    const currentMonth = monthIndex(today);
    let selectedMonth = initialDate
      ? Number(initialDate.slice(0, 4)) * 12 + Number(initialDate.slice(5, 7)) - 1
      : currentMonth;
    const todayKey = monthDates(currentMonth, today)[0];

    this.root.innerHTML = `
      <div class="dashboard">
        <nav class="top-nav">
          <img class="top-nav__logo" src="${asset("assets/logo_cut_red.png")}" alt="ICpEP-MMCL" />
          ${renderSocialLinks("top-nav__social")}
          <span class="top-nav__academic-year">Academic Year 2026-2027</span>
          <button class="button button--primary" type="button" id="logout-btn">Log out</button>
        </nav>
        <div class="grand-total-card">
          <div class="gradient-bg">
            <iframe
              class="gradient-bg__iframe"
              src="${GRADIENT_URL}"
              title="Gradient"
              aria-hidden="true"
              loading="lazy"
            ></iframe>
          </div>
          <div class="grand-total-card__content">
            <div class="grand-total__label">Grand Total</div>
            <p class="grand-total__amount" data-count="${grandTotal}" data-delay="250">₱${grandTotal.toLocaleString()}</p>
          </div>
        </div>

        <section class="accounts">
          <div class="accounts__header">
            <h2>Accounts</h2>
            ${visiblePositions.length > 0
              ? '<button class="filter-chip active" type="button" id="select-all" aria-pressed="true">Unselect all</button>'
              : ""}
          </div>
          ${visiblePositions.length > 0
            ? '<p class="accounts__hint" id="accounts-hint">Tap an account to see just that one.</p>'
            : ""}
          <div class="accounts__grid">
            ${visiblePositions.length === 0
              ? `
            <div class="empty-state">
              <svg class="empty-state__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M3 9h18M7 15h4" />
              </svg>
              <p class="empty-state__title">No accounts yet</p>
              <p class="empty-state__hint">Add an account with the + button to get started.</p>
            </div>
            `
              : ""}
            ${visiblePositions
              .map(
                (position) => `
              <button class="account-card" type="button" data-position="${escapeHtml(position)}" aria-pressed="true">
                <span class="account-card__position">${escapeHtml(position)}</span>
                <span class="account-card__wallets">
                ${this.wallets.filter((w) => w.position === position)
                  .map(
                    (w) => `
                    <span class="account-card__wallet">
                      <span class="account-card__name">${w.type}</span>
                      <span class="account-card__balance" data-count="${w.balance}" data-delay="700">₱${w.balance.toLocaleString()}</span>
                    </span>
                  `,
                  )
                  .join("")}
                </span>
              </button>
            `,
              )
              .join("")}
          </div>
        </section>

        <section class="transactions">
          <div class="transactions__header">
            <h2>Transactions</h2>
            <div class="tx-search-controls">
              <div class="tx-search-box">
                <input type="text" id="tx-search" placeholder="Search or type a date..." />
                <button class="tx-date-toggle" type="button" id="tx-date-toggle" aria-label="Filter by date range" aria-expanded="false">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M7 2v3M17 2v3M3 9h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2Z"/>
                  </svg>
                </button>
              </div>
              <button class="tx-collapse-toggle" type="button" id="tx-collapse-toggle" aria-pressed="false">Collapse all</button>
              <div class="tx-date-picker" id="tx-date-picker" hidden>
                <label>From<input type="date" id="tx-date-from" /></label>
                <label>To<input type="date" id="tx-date-to" /></label>
                <button type="button" id="tx-date-clear">Clear</button>
              </div>
            </div>
          </div>
          <div class="transactions__filters">
            <button class="filter-chip active" data-filter="all" aria-pressed="true">All</button>
            <button class="filter-chip" data-filter="income">Income</button>
            <button class="filter-chip" data-filter="expense">Expense</button>
            <button class="filter-chip" data-filter="transfer">Transfer</button>
          </div>
          <div class="transactions__list" id="tx-list">
          </div>
          <div class="empty-state" id="tx-empty" hidden>
            <svg class="empty-state__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" />
              <path d="M9 8h6M9 12h6" />
            </svg>
            <p class="empty-state__title"></p>
            <p class="empty-state__hint"></p>
            <button class="button button--primary empty-state__action" type="button" hidden>Reset filters</button>
          </div>
          <nav class="tx-pagination" aria-label="Transaction month">
            <button type="button" id="tx-next-month" aria-label="Newer month">‹</button>
            <span id="tx-month-label" aria-live="polite"></span>
            <button type="button" id="tx-previous-month" aria-label="Older month">›</button>
          </nav>
        </section>

        <div class="fab-menu" id="fab-menu">
          <div class="fab-backdrop" id="fab-backdrop"></div>
          <button
            class="fab"
            id="fab"
            type="button"
            aria-label="Open actions menu"
            aria-expanded="false"
            aria-controls="fab-actions"
          >+</button>
          <div class="fab-actions" id="fab-actions">
            <button class="fab-action" type="button" data-action="account">Add Account</button>
            <button class="fab-action" type="button" data-action="transaction" data-type="transfer">Transfer</button>
            <button class="fab-action" type="button" data-action="transaction" data-type="income">Add Income</button>
            <button class="fab-action" type="button" data-action="expense" data-type="expense">Add Expense</button>
          </div>
        </div>
        <dialog class="edit-modal" id="edit-modal" aria-labelledby="edit-modal-title">
          <div class="edit-modal__header">
            <h2 id="edit-modal-title">Edit transaction</h2>
            <button class="edit-modal__close" type="button" aria-label="Close edit dialog">×</button>
          </div>
          <p class="edit-modal__placeholder">Edit content coming soon.</p>
        </dialog>
        <dialog class="edit-modal" id="account-modal" aria-labelledby="account-modal-title">
          <div class="edit-modal__header">
            <h2 id="account-modal-title">Add account</h2>
            <button class="edit-modal__close" type="button" aria-label="Close add account dialog">×</button>
          </div>
          <form class="account-form" id="account-form">
            <label id="account-position-label" for="account-position">Position that will hold the money</label>
            <div class="account-position" id="account-position-picker">
              <button class="account-position__toggle" id="account-position" type="button" role="combobox"
                aria-labelledby="account-position-label account-position-value" aria-controls="account-position-list"
                aria-haspopup="listbox" aria-expanded="false" aria-required="true" ${availablePositions.length === 0 ? "disabled" : ""}>
                <span id="account-position-value">${availablePositions.length === 0 ? "No positions available" : "Select a position"}</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
              </button>
              <div class="account-position__list" id="account-position-list" role="listbox" aria-labelledby="account-position-label" hidden>
                ${availablePositions.map((position, index) => `<div class="account-position__option" id="account-position-option-${index}" role="option" aria-selected="false" data-position="${escapeHtml(position)}">${escapeHtml(position)}</div>`).join("")}
              </div>
            </div>
            <fieldset class="account-form__amounts">
              <legend>Initial amounts</legend>
              <div class="account-form__amount-grid">
                <div class="account-form__field">
                  <label for="account-cash">Cash</label>
                  <input id="account-cash" name="cash" type="number" min="0" step="0.01" value="0" required />
                </div>
                <div class="account-form__field">
                  <label for="account-gcash">GCash</label>
                  <input id="account-gcash" name="gcash" type="number" min="0" step="0.01" value="0" required />
                </div>
              </div>
            </fieldset>
            <p class="account-form__hint">${availablePositions.length === 0 ? "All positions have non-zero balances. " : ""}</p>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit" ${availablePositions.length === 0 ? "disabled" : ""}>Create account</button>
          </form>
        </dialog>
        <dialog class="edit-modal" id="transaction-modal" aria-labelledby="transaction-modal-title">
          <div class="edit-modal__header">
            <h2 id="transaction-modal-title">Add transaction</h2>
            <button class="edit-modal__close" type="button" aria-label="Close add transaction dialog">×</button>
          </div>
          <form class="account-form" id="transaction-form" novalidate>
            <p class="transaction-form__progress" id="transaction-progress" aria-live="polite">Step 1 of 2</p>
            <div class="transaction-form__step" id="transaction-details">
              <h3 id="transaction-details-heading" tabindex="-1">Transaction details</h3>
              <label for="transaction-title">Title</label>
              <input id="transaction-title" type="text" required />
              <label for="transaction-amount">Amount</label>
              <input id="transaction-amount" type="number" min="0.01" step="0.01" required />
              <label for="transaction-date">Date</label>
              <input id="transaction-date" type="date" min="${Math.floor(firstAvailableMonth(today) / 12)}-${String(firstAvailableMonth(today) % 12 + 1).padStart(2, "0")}-01" max="${todayKey}" required />
              <div class="account-form__field" id="transaction-category-field">
                <label for="transaction-category">Category</label>
                <div class="account-position" id="transaction-category-picker">
                  <input id="transaction-category" type="text" role="combobox" aria-autocomplete="list"
                    aria-controls="transaction-categories" aria-expanded="false" autocomplete="off" required />
                  <div class="account-position__list" id="transaction-categories" role="listbox" aria-label="Categories" hidden>
                    ${transactionCategories(this.transactions).map((category, index) => `<div class="account-position__option" id="transaction-category-option-${index}" role="option" aria-selected="false">${escapeHtml(category)}</div>`).join("")}
                  </div>
                </div>
                <span class="account-form__hint">Search an existing category or enter a new one.</span>
              </div>
            </div>
            <div class="transaction-form__step" id="transaction-wallets" hidden>
              <h3 id="transaction-wallets-heading" tabindex="-1">Choose wallets</h3>
              <label id="transaction-wallet-label" for="transaction-wallet">Account wallet</label>
              ${renderTransactionPicker("transaction-wallet", "Select a wallet", transactionWallets(this.wallets).map((wallet) => ({ value: wallet.id, label: wallet.name })))}
              <div class="account-form__field" id="transaction-destination-field" hidden>
                <label id="transaction-destination-label" for="transaction-destination">To wallet</label>
                ${renderTransactionPicker("transaction-destination", "Select a wallet", transactionWallets(this.wallets).map((wallet) => ({ value: wallet.id, label: wallet.name })))}
              </div>
            </div>
            <div class="transaction-form__actions">
              <button class="button transaction-form__back" id="transaction-back" type="button" hidden>Back</button>
              <button class="button button--primary" id="transaction-submit" type="submit">Next</button>
            </div>
          </form>
        </dialog>
      </div>
    `;

    const renderMonth = (dates: string[]): void => {
      const list = this.root.querySelector<HTMLElement>("#tx-list")!;
      list.innerHTML = dates.map((date) => {
        const txs = transactionsByDate[date] ?? [];
        const title = `<span class="tx-date-heading">${date === todayKey ? '<span class="tx-date-today">Today</span>' : ""}<span class="tx-date-title">${formatDateLabel(date)}</span></span>`;
        if (txs.length === 0) {
          return `
            <div class="tx-date-section" data-date="${date}">
              <button class="tx-date-header tx-date-add" type="button" aria-label="Add transaction for ${formatDateLabel(date)}">
                ${title}
                <span class="tx-date-line"></span>
                <span class="tx-date-plus" aria-hidden="true">+</span>
              </button>
            </div>`;
        }
        return `
              <details class="tx-date-section" data-date="${date}" open>
                <summary class="tx-date-header">
                  ${title}
                  <span class="tx-date-line"></span>
                  <span class="tx-date-meta">
                    <span class="tx-date-count">${txs.length} item${txs.length === 1 ? '' : 's'}</span>
                    <svg class="tx-date-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                  </span>
                </summary>
                <div class="tx-date-content">
                  ${txs.slice().reverse().map(
                    (t) => `
                    <div class="tx-item-shell">
                      <span class="tx-item__hover-zone" aria-hidden="true"></span>
                      <button
                        class="tx-item__swipe-action"
                        type="button"
                        aria-label="Add edit history for ${escapeHtml(t.description)}"
                      >Edit</button>
                      <div class="tx-item" role="group" aria-label="${escapeHtml(t.description)}. Drag left to add edit history" data-transaction-id="${escapeHtml(t.id)}" data-type="${t.type}" data-positions="${[t.wallet, t.fromWallet, t.toWallet]
                        .filter((name): name is string => Boolean(name))
                        .map((name) => this.wallets.find((w) => w.name === name)?.position ?? "")
                        .filter(Boolean)
                        .filter((position, index, all) => all.indexOf(position) === index)
                        .map(escapeHtml)
                        .join("|")}">
                        <span class="tx-item__drag-hint" aria-hidden="true">
                          <svg viewBox="0 0 16 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 4v16M11 4v16"/></svg>
                        </span>
                        <div class="tx-item__top">
                          <div class="tx-item__main">
                            ${t.category && t.category.toLocaleLowerCase() !== "initial balance" ? `<span class="tx-item__category">${escapeHtml(t.category)}</span>` : ""}
                            <p class="tx-item__desc">${escapeHtml(t.description)}</p>
                          </div>
                          <div class="tx-item__details">
                            <p class="tx-item__amount ${t.type}">${formatTransactionAmount(t.type, t.amount)}</p>
                            <p class="tx-item__wallet">${t.type === "transfer"
                              ? `from ${escapeHtml(t.fromWallet ?? "")} to ${escapeHtml(t.toWallet ?? "")}`
                              : `${t.type === "income" ? "to" : "from"} ${escapeHtml(t.wallet ?? "")}`}</p>
                          </div>
                        </div>
                        <div class="tx-item__history">
                          ${renderTransactionHistory(t)}
                        </div>
                      </div>
                    </div>
                  `
                  ).join("")}
                </div>
              </details>
            `;
      }).join("");
    };

    const fabMenu = this.root.querySelector<HTMLElement>("#fab-menu");
    const fab = this.root.querySelector<HTMLButtonElement>("#fab");
    let actionDate = todayKey;
    const setMenuOpen = (open: boolean): void => {
      fabMenu?.classList.toggle("is-open", open);
      fab?.setAttribute("aria-expanded", String(open));
      fab?.setAttribute("aria-label", open ? "Close actions menu" : "Open actions menu");
      if (!open) actionDate = todayKey;
    };
    fab?.addEventListener("click", () => {
      setMenuOpen(!fabMenu?.classList.contains("is-open"));
    });
    this.root
      .querySelector<HTMLElement>("#fab-backdrop")
      ?.addEventListener("click", () => setMenuOpen(false));
    fabMenu?.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        fab?.focus();
      }
    });
    const accountModal = this.root.querySelector<HTMLDialogElement>("#account-modal")!;
    const accountForm = this.root.querySelector<HTMLFormElement>("#account-form")!;
    let accountInitialDate = todayKey;
    const accountPosition = this.root.querySelector<HTMLButtonElement>("#account-position")!;
    const positionPicker = this.root.querySelector<HTMLElement>("#account-position-picker")!;
    const positionValue = this.root.querySelector<HTMLElement>("#account-position-value")!;
    const positionList = this.root.querySelector<HTMLElement>("#account-position-list")!;
    const positionOptions = [...positionList.querySelectorAll<HTMLElement>("[role=option]")];
    const accountCash = this.root.querySelector<HTMLInputElement>("#account-cash")!;
    const accountGcash = this.root.querySelector<HTMLInputElement>("#account-gcash")!;
    const accountError = accountForm.querySelector<HTMLElement>(".account-form__error")!;
    let selectedPosition = "";
    let activePosition = 0;
    let positionSearch = "";
    let lastPositionKeyTime = 0;
    const setActivePosition = (index: number): void => {
      activePosition = Math.max(0, Math.min(index, positionOptions.length - 1));
      positionOptions.forEach((option, optionIndex) => {
        option.classList.toggle("is-active", optionIndex === activePosition);
      });
      accountPosition.setAttribute("aria-activedescendant", positionOptions[activePosition].id);
      positionOptions[activePosition].scrollIntoView({ block: "nearest" });
    };
    const setPositionListOpen = (open: boolean): void => {
      positionList.hidden = !open;
      accountPosition.setAttribute("aria-expanded", String(open));
      if (open) {
        const selectedIndex = availablePositions.indexOf(selectedPosition);
        setActivePosition(selectedIndex < 0 ? 0 : selectedIndex);
      } else {
        accountPosition.removeAttribute("aria-activedescendant");
      }
    };
    const selectPosition = (index: number): void => {
      selectedPosition = availablePositions[index];
      positionValue.textContent = selectedPosition;
      positionOptions.forEach((option, optionIndex) => {
        option.setAttribute("aria-selected", String(optionIndex === index));
      });
      accountPosition.removeAttribute("aria-invalid");
      accountError.hidden = true;
      setPositionListOpen(false);
      accountPosition.focus();
    };
    accountPosition.addEventListener("click", () => setPositionListOpen(positionList.hidden));
    accountPosition.addEventListener("keydown", (event) => {
      if (event.key === "Tab") {
        setPositionListOpen(false);
      } else if (event.key === "Escape" && !positionList.hidden) {
        event.preventDefault();
        event.stopPropagation();
        setPositionListOpen(false);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (positionList.hidden) {
          setPositionListOpen(true);
          if (!selectedPosition && event.key === "ArrowUp") setActivePosition(positionOptions.length - 1);
        } else {
          setActivePosition(activePosition + (event.key === "ArrowDown" ? 1 : -1));
        }
      } else if (!positionList.hidden && (event.key === "Home" || event.key === "End")) {
        event.preventDefault();
        setActivePosition(event.key === "Home" ? 0 : positionOptions.length - 1);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (positionList.hidden) setPositionListOpen(true);
        else selectPosition(activePosition);
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const now = Date.now();
        positionSearch = (now - lastPositionKeyTime > 700 ? "" : positionSearch) + event.key.toLocaleLowerCase();
        lastPositionKeyTime = now;
        const index = availablePositions.findIndex((position) => position.toLocaleLowerCase().startsWith(positionSearch));
        if (index >= 0) {
          if (positionList.hidden) setPositionListOpen(true);
          setActivePosition(index);
        }
      }
    });
    positionList.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const option = event.target.closest<HTMLElement>("[role=option]");
      if (option) selectPosition(positionOptions.indexOf(option));
    });
    accountModal.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Node && !positionPicker.contains(event.target)) setPositionListOpen(false);
    });
    accountModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => accountModal.close());
    accountModal.addEventListener("click", (event) => {
      if (event.target === accountModal) accountModal.close();
    });
    accountModal.addEventListener("close", () => {
      accountModal.querySelector(".toast-region")?.remove();
    });
    accountForm.addEventListener("input", () => {
      accountError.hidden = true;
      accountModal.querySelectorAll<HTMLElement>(".toast--error")
        .forEach((toast) => toast.dispatchEvent(new Event("toast:dismiss")));
    });
    accountForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const result = createAccount(this.wallets, selectedPosition, accountCash.valueAsNumber, accountGcash.valueAsNumber);
      if (result.error !== undefined) {
        if (result.error === ZERO_BALANCE_ERROR) {
          showToast(result.error, "error", accountModal);
          accountCash.focus();
          return;
        }
        accountError.textContent = result.error;
        accountError.hidden = false;
        if (!selectedPosition) {
          accountPosition.setAttribute("aria-invalid", "true");
          accountPosition.focus();
        }
        return;
      }
      const createdWallets = result.wallets.filter((wallet) =>
        wallet.position.toLocaleLowerCase() === selectedPosition.toLocaleLowerCase(),
      );
      const initialTransactions = createInitialBalanceTransactions(
        createdWallets,
        accountInitialDate,
      );
      this.wallets = result.wallets;
      this.transactions.push(...initialTransactions);
      accountModal.close();
      this.render();
      showToast("Account created.", "info");
    });
    const transactionModal = this.root.querySelector<HTMLDialogElement>("#transaction-modal")!;
    const transactionForm = this.root.querySelector<HTMLFormElement>("#transaction-form")!;
    const transactionDate = this.root.querySelector<HTMLInputElement>("#transaction-date")!;
    const transactionTitle = this.root.querySelector<HTMLInputElement>("#transaction-title")!;
    const transactionAmount = this.root.querySelector<HTMLInputElement>("#transaction-amount")!;
    const transactionCategory = this.root.querySelector<HTMLInputElement>("#transaction-category")!;
    const transactionCategoryField = this.root.querySelector<HTMLElement>("#transaction-category-field")!;
    const transactionWalletLabel = this.root.querySelector<HTMLElement>("#transaction-wallet-label")!;
    const transactionDestinationField = this.root.querySelector<HTMLElement>("#transaction-destination-field")!;
    const transactionDetails = this.root.querySelector<HTMLElement>("#transaction-details")!;
    const transactionWalletsStep = this.root.querySelector<HTMLElement>("#transaction-wallets")!;
    const transactionProgress = this.root.querySelector<HTMLElement>("#transaction-progress")!;
    const transactionBack = this.root.querySelector<HTMLButtonElement>("#transaction-back")!;
    const transactionSubmit = this.root.querySelector<HTMLButtonElement>("#transaction-submit")!;
    let transactionType: Transaction["type"] = "expense";
    let transactionStep = 1;
    const categoryPicker = this.root.querySelector<HTMLElement>("#transaction-category-picker")!;
    const categoryList = this.root.querySelector<HTMLElement>("#transaction-categories")!;
    const categoryOptions = [...categoryList.querySelectorAll<HTMLElement>("[role=option]")];
    let activeCategory = -1;
    const closeCategories = (): void => {
      categoryList.hidden = true;
      transactionCategory.setAttribute("aria-expanded", "false");
      transactionCategory.removeAttribute("aria-activedescendant");
      activeCategory = -1;
      categoryOptions.forEach((option) => option.classList.remove("is-active"));
    };
    const filterCategories = (): void => {
      const term = transactionCategory.value.trim().toLocaleLowerCase();
      categoryOptions.forEach((option) => {
        option.hidden = !(option.textContent ?? "").toLocaleLowerCase().includes(term);
        option.classList.remove("is-active");
        option.setAttribute("aria-selected", String(Boolean(term) && (option.textContent ?? "").toLocaleLowerCase() === term));
      });
      activeCategory = -1;
      transactionCategory.removeAttribute("aria-activedescendant");
      categoryList.hidden = !categoryOptions.some((option) => !option.hidden);
      transactionCategory.setAttribute("aria-expanded", String(!categoryList.hidden));
    };
    const selectCategory = (option: HTMLElement): void => {
      transactionCategory.value = option.textContent ?? "";
      transactionCategory.dispatchEvent(new Event("input", { bubbles: true }));
      closeCategories();
      transactionCategory.focus();
    };
    transactionCategory.addEventListener("focus", filterCategories);
    transactionCategory.addEventListener("input", filterCategories);
    transactionCategory.addEventListener("blur", closeCategories);
    transactionCategory.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !categoryList.hidden) {
        event.preventDefault();
        event.stopPropagation();
        closeCategories();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (categoryList.hidden) filterCategories();
        const visible = categoryOptions.filter((option) => !option.hidden);
        if (!visible.length) return;
        activeCategory = activeCategory < 0
          ? (event.key === "ArrowDown" ? 0 : visible.length - 1)
          : Math.max(0, Math.min(visible.length - 1, activeCategory + (event.key === "ArrowDown" ? 1 : -1)));
        categoryOptions.forEach((option) => option.classList.toggle("is-active", option === visible[activeCategory]));
        transactionCategory.setAttribute("aria-activedescendant", visible[activeCategory].id);
        visible[activeCategory].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" && !categoryList.hidden && activeCategory >= 0) {
        event.preventDefault();
        selectCategory(categoryOptions.filter((option) => !option.hidden)[activeCategory]);
      }
    });
    categoryList.addEventListener("pointerdown", (event) => event.preventDefault());
    categoryList.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const option = event.target.closest<HTMLElement>("[role=option]");
      if (option) selectCategory(option);
    });
    transactionModal.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Node && !categoryPicker.contains(event.target)) closeCategories();
    });
    const updateTransactionType = (): void => {
      const transfer = transactionType === "transfer";
      transactionCategoryField.hidden = transfer;
      transactionCategory.required = !transfer;
      transactionCategory.disabled = transfer;
      transactionDestinationField.hidden = !transfer;
      closeCategories();
      transactionDestination.close();
      syncTransferWallets();
      transactionWalletLabel.textContent = transfer ? "From wallet" : transactionType === "income" ? "To wallet" : "From wallet";
      this.root.querySelector<HTMLElement>("#transaction-modal-title")!.textContent =
        transfer ? "Transfer" : transactionType === "income" ? "Add income" : "Add expense";
      this.root.querySelector<HTMLElement>("#transaction-wallets-heading")!.textContent = transfer ? "Choose wallets" : "Choose wallet";
    };
    const syncTransferWallets = (): void => {
      const transfer = transactionType === "transfer";
      if (transfer && transactionWallet.value() && transactionWallet.value() === transactionDestination.value()) {
        transactionDestination.setValue("");
      }
      const availableWalletIds = new Set((transactionType === "expense"
        ? expenseTransactionWallets(this.wallets, transactionAmount.valueAsNumber)
        : transactionWallets(this.wallets)).map((wallet) => wallet.id));
      transactionWallet.filter((walletId) => availableWalletIds.has(walletId));
      transactionWallet.exclude(transfer ? transactionDestination.value() : "");
      transactionDestination.exclude(transfer ? transactionWallet.value() : "");
    };
    const transactionWallet = setupTransactionPicker(transactionModal, "transaction-wallet", "Select a wallet", syncTransferWallets);
    const transactionDestination = setupTransactionPicker(transactionModal, "transaction-destination", "Select a wallet", syncTransferWallets);
    transactionAmount.addEventListener("input", syncTransferWallets);
    const setTransactionStep = (step: 1 | 2, focus = true): void => {
      transactionStep = step;
      transactionDetails.hidden = step !== 1;
      transactionWalletsStep.hidden = step !== 2;
      transactionBack.hidden = step === 1;
      transactionSubmit.textContent = step === 1 ? "Next" : "Create transaction";
      transactionProgress.textContent = `Step ${step} of 2`;
      closeCategories();
      transactionWallet.close();
      transactionDestination.close();
      if (focus) {
        this.root.querySelector<HTMLElement>(step === 1 ? "#transaction-details-heading" : "#transaction-wallets-heading")!.focus();
      }
    };
    const validateTransactionDetails = (): boolean => {
      transactionTitle.setCustomValidity(transactionTitle.value.trim() ? "" : "Enter a title.");
      transactionCategory.setCustomValidity(
        transactionType === "transfer" || transactionCategory.value.trim() ? "" : "Enter a category.",
      );
      const fields = [transactionTitle, transactionAmount, transactionDate];
      if (transactionType !== "transfer") fields.push(transactionCategory);
      for (const field of fields) {
        if (!field.reportValidity()) return false;
      }
      return true;
    };
    const openTransaction = (type: Transaction["type"], date: string): void => {
      transactionForm.reset();
      transactionTitle.setCustomValidity("");
      transactionCategory.setCustomValidity("");
      transactionType = type;
      transactionWallet.setValue("");
      transactionDestination.setValue("");
      syncTransferWallets();
      closeCategories();
      transactionDate.value = date;
      updateTransactionType();
      setTransactionStep(1, false);
      transactionModal.showModal();
      transactionTitle.focus();
    };
    transactionBack.addEventListener("click", () => setTransactionStep(1));
    transactionModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => transactionModal.close());
    transactionModal.addEventListener("click", (event) => {
      if (event.target === transactionModal) transactionModal.close();
    });
    transactionModal.addEventListener("close", () => transactionModal.querySelector(".toast-region")?.remove());
    transactionForm.addEventListener("input", () => {
      transactionTitle.setCustomValidity("");
      transactionCategory.setCustomValidity("");
      transactionModal.querySelectorAll<HTMLElement>(".toast--error")
        .forEach((toast) => toast.dispatchEvent(new Event("toast:dismiss")));
    });
    transactionForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (transactionStep === 1) {
        if (validateTransactionDetails()) setTransactionStep(2);
        return;
      }
      if (![transactionTitle, transactionAmount, transactionDate, ...(transactionType === "transfer" ? [] : [transactionCategory])].every((field) => field.checkValidity())) {
        setTransactionStep(1);
        validateTransactionDetails();
        return;
      }
      if (!transactionWallet.value()) {
        showToast("Select an existing account wallet.", "error", transactionModal);
        transactionWallet.focus();
        return;
      }
      if (transactionType === "transfer" && !transactionDestination.value()) {
        showToast("Select a destination wallet.", "error", transactionModal);
        transactionDestination.focus();
        return;
      }
      const result = createTransaction(this.wallets, this.transactions, {
        id: crypto.randomUUID(),
        date: transactionDate.value,
        type: transactionType,
        description: transactionTitle.value,
        amount: transactionAmount.valueAsNumber,
        category: transactionCategory.value,
        walletId: transactionWallet.value(),
        toWalletId: transactionDestination.value(),
      });
      if (result.error !== undefined) {
        showToast(result.error, "error", transactionModal);
        return;
      }
      const date = transactionDate.value;
      this.wallets = result.wallets;
      this.transactions.push(result.transaction);
      transactionModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(date);
      showToast("Transaction created.", "info");
    });
    this.root.querySelectorAll<HTMLElement>(".fab-action").forEach((action) => {
      action.addEventListener("click", () => {
        const date = actionDate;
        setMenuOpen(false);
        if (action.dataset.action === "account") {
          accountInitialDate = date;
          accountForm.reset();
          selectedPosition = "";
          positionValue.textContent = availablePositions.length === 0 ? "No positions available" : "Select a position";
          positionOptions.forEach((option) => option.setAttribute("aria-selected", "false"));
          accountPosition.removeAttribute("aria-invalid");
          setPositionListOpen(false);
          accountError.hidden = true;
          accountModal.showModal();
          if (availablePositions.length > 0) accountPosition.focus();
        } else if (action.dataset.type === "income" || action.dataset.type === "expense" || action.dataset.type === "transfer") {
          openTransaction(action.dataset.type, date);
        }
      });
    });

    const logoutBtn = this.root.querySelector<HTMLButtonElement>("#logout-btn");
    logoutBtn?.addEventListener("click", () => void this.signOut());

    const search = this.root.querySelector<HTMLInputElement>("#tx-search");
    const dateToggle = this.root.querySelector<HTMLButtonElement>("#tx-date-toggle");
    const datePicker = this.root.querySelector<HTMLElement>("#tx-date-picker");
    const dateFrom = this.root.querySelector<HTMLInputElement>("#tx-date-from");
    const dateTo = this.root.querySelector<HTMLInputElement>("#tx-date-to");
    const dateClear = this.root.querySelector<HTMLButtonElement>("#tx-date-clear");
    const collapseToggle = this.root.querySelector<HTMLButtonElement>("#tx-collapse-toggle");
    const chips = this.root.querySelectorAll<HTMLElement>(".transactions__filters .filter-chip");
    const cards = this.root.querySelectorAll<HTMLButtonElement>(".account-card");
    const selectAll = this.root.querySelector<HTMLButtonElement>("#select-all");
    const accountsHint = this.root.querySelector<HTMLElement>("#accounts-hint");
    const list = this.root.querySelector<HTMLElement>("#tx-list")!;
    const previousMonth = this.root.querySelector<HTMLButtonElement>("#tx-previous-month")!;
    const nextMonth = this.root.querySelector<HTMLButtonElement>("#tx-next-month")!;
    const monthHeading = this.root.querySelector<HTMLElement>("#tx-month-label")!;
    const pagination = this.root.querySelector<HTMLElement>(".tx-pagination")!;
    const empty = this.root.querySelector<HTMLElement>("#tx-empty")!;
    const emptyTitle = empty.querySelector<HTMLElement>(".empty-state__title")!;
    const emptyHint = empty.querySelector<HTMLElement>(".empty-state__hint")!;
    const clearBtn = empty.querySelector<HTMLButtonElement>(".empty-state__action")!;
    let activeTypes = new Set<string>(); // empty means All
    let selected = new Set(positions);
    let activeSearch = "";

    const matchingSearchMonths = (rawTerm: string): number[] => {
      const term = rawTerm.toLocaleLowerCase();
      const months = new Set<number>();
      this.transactions.forEach((transaction) => {
        if (activeTypes.size > 0 && !activeTypes.has(transaction.type)) return;
        const walletNames = [transaction.wallet, transaction.fromWallet, transaction.toWallet]
          .filter((name): name is string => Boolean(name));
        const transactionPositions = walletNames
          .map((name) => this.wallets.find((wallet) => wallet.name === name)?.position)
          .filter((position): position is string => Boolean(position));
        if (selected.size !== positions.length &&
            !transactionPositions.some((position) => selected.has(position))) return;
        const dateLabel = formatDateLabel(transaction.date);
        const historyText = transaction.editHistory.map((edit) => `${edit.description} ${edit.amount}`).join(" ");
        const searchableText = [
          transaction.date,
          dateLabel,
          transaction.description,
          transaction.category,
          formatTransactionAmount(transaction.type, transaction.amount),
          ...walletNames,
          historyText,
        ].filter(Boolean).join(" ").toLocaleLowerCase();
        if (!searchableText.includes(term)) return;
        const [year, month] = transaction.date.split("-").map(Number);
        const monthNumber = year * 12 + month - 1;
        if (monthNumber >= firstAvailableMonth(today) && monthNumber <= currentMonth) {
          months.add(monthNumber);
        }
      });
      return [...months].sort((a, b) => a - b);
    };

    // One place decides what shows, so search and filter work together.
    const applyFilters = (): void => {
      const rawTerm = activeSearch;
      const term = rawTerm.toLocaleLowerCase();
      const sections = list.querySelectorAll<HTMLElement>(".tx-date-section");
      const rangeActive = Boolean(dateFrom?.value || dateTo?.value);
      const searchMonths = rawTerm && !rangeActive ? matchingSearchMonths(rawTerm) : [];
      let totalVisible = 0;
      const filtering = Boolean(rawTerm || dateFrom?.value || dateTo?.value) ||
        activeTypes.size > 0 || selected.size !== positions.length;

      sections.forEach((section) => {
        const date = section.dataset.date ?? "";
        const dateLabel = formatDateLabel(date).toLocaleLowerCase();
        const matchesDateRange =
          (!dateFrom?.value || date >= dateFrom.value) &&
          (!dateTo?.value || date <= dateTo.value);
        const items = section.querySelectorAll<HTMLElement>(".tx-item");
        let sectionVisible = 0;
        const entering: HTMLElement[] = [];
        items.forEach((item) => {
          const matchesType = activeTypes.size === 0 || activeTypes.has(item.dataset.type ?? "");
          const matchesText =
            term.length === 0 ||
            (item.textContent?.toLocaleLowerCase() ?? "").includes(term) ||
            dateLabel.includes(term) ||
            date.includes(term);
          const matchesAccount =
            selected.size === positions.length ||
            (item.dataset.positions ?? "").split("|").some((position) => selected.has(position));
          const show = matchesType && matchesText && matchesAccount && matchesDateRange;
          const wasHidden = item.style.display === "none";
          item.style.display = show ? "" : "none";
          const shell = item.closest<HTMLElement>(".tx-item-shell");
          if (shell) shell.style.display = show ? "" : "none";
          if (show) {
            sectionVisible += 1;
            totalVisible += 1;
            if (wasHidden) {
              entering.push(item);
            }
          }
        });
        const emptyDateMatches = !rawTerm && items.length === 0 && matchesDateRange;
        section.style.display =
          sectionVisible > 0 || emptyDateMatches || (!rawTerm && items.length > 0) ? "" : "none";
        const count = section.querySelector<HTMLElement>(".tx-date-count");
        if (count) count.textContent = `${sectionVisible} item${sectionVisible === 1 ? "" : "s"}`;
        if (section instanceof HTMLDetailsElement && section.open) {
          animateTransactionItems(entering);
        }
      });

      const noSearchResults = Boolean(rawTerm) && totalVisible === 0;
      list.hidden = selected.size === 0 || ((rangeActive || rawTerm) && totalVisible === 0);
      pagination.hidden = selected.size === 0 || rangeActive ||
        (Boolean(rawTerm) && searchMonths.length <= 1) || noSearchResults;
      const hasNoTransactions = this.transactions.length === 0;
      empty.hidden = totalVisible > 0 || (!filtering && !hasNoTransactions);
      if (empty.hidden) {
        return;
      }

      const items = list.querySelectorAll<HTMLElement>(".tx-item");
      const hasAny = items.length > 0;
      clearBtn.hidden = hasNoTransactions;
      clearBtn.textContent = selected.size === 0 ? "Select all accounts" : "Reset filters";
      if (hasNoTransactions) {
        emptyTitle.textContent = "No transactions yet";
        emptyHint.textContent = "Add a transaction with the + button to get started.";
      } else if (selected.size === 0) {
        emptyTitle.textContent = "No accounts selected";
        emptyHint.textContent = "Pick an account above to see its transactions.";
      } else if (rawTerm) {
        emptyTitle.textContent = "No matching transactions";
        emptyHint.textContent = `Nothing matches “${rawTerm}”. Try a different search or filter.`;
      } else if (activeTypes.size > 0) {
        emptyTitle.textContent = `No ${[...activeTypes].join(" or ")} transactions`;
        emptyHint.textContent = "Try another filter, or add one with the + button.";
      } else if (dateFrom?.value || dateTo?.value) {
        emptyTitle.textContent = "No transactions in this date range";
        emptyHint.textContent = "Try another date range.";
      } else if (!hasAny) {
        emptyTitle.textContent = "No transactions this month";
        emptyHint.textContent = "Choose another month or reset the filters.";
      } else {
        emptyTitle.textContent =
          selected.size === 1
            ? `No transactions for ${[...selected][0]}`
            : "No transactions for these accounts";
        emptyHint.textContent = "Pick another account, or press Select all.";
      }
    };

    // Red card = its transactions are showing. Gray card = hidden.
    const syncAccounts = (): void => {
      cards.forEach((card) => {
        card.setAttribute("aria-pressed", String(selected.has(card.dataset.position ?? "")));
      });
      const allSelected = selected.size === positions.length;
      if (selectAll) {
        selectAll.classList.toggle("active", allSelected);
        selectAll.setAttribute("aria-pressed", String(allSelected));
        selectAll.textContent = allSelected ? "Unselect all" : "Select all";
      }
      if (accountsHint) {
        accountsHint.textContent = allSelected
          ? "Tap an account to see just that one."
          : selected.size === 0
            ? "Tap an account to show its transactions."
            : "Tap more accounts to add them, or press Select all.";
      }

      if (activeSearch) initializeMonth();
      else applyFilters();
    };

    const toggleAccount = (position: string): void => {
      if (selected.size === positions.length) {
        selected = new Set([position]); // from "all", a tap shows just that account
      } else if (selected.has(position)) {
        selected.delete(position); // removing the last one leaves nothing selected
      } else {
        selected.add(position);
      }
      syncAccounts();
    };

    cards.forEach((card) => {
      card.addEventListener("click", () => toggleAccount(card.dataset.position ?? ""));
    });
    selectAll?.addEventListener("click", () => {
      if (selected.size === positions.length) {
        selected = new Set(); // unselect all
        syncAccounts();
      } else {
        selected = new Set(positions); // select all
        syncAccounts();
      }
    });

    // Sliding transaction pills let lastActiveFilter = "all";


const syncTypes = (): void => {
  const isActive = (chip: HTMLElement): boolean => {
    const filter = chip.dataset.filter ?? "all";
    return filter === "all"
      ? activeTypes.size === 0
      : activeTypes.has(filter);
  };

  chips.forEach((chip) => {
    const active = isActive(chip);
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", String(active));
  });

  if (activeSearch) initializeMonth();
  else applyFilters();
};

const toggleType = (filter: string): void => {
  if (filter === "all") {
    activeTypes = new Set();
  } else if (activeTypes.has(filter)) {
    activeTypes.delete(filter);
  } else {
    activeTypes.add(filter);
    if (activeTypes.size === chips.length - 1) {
      activeTypes = new Set();
    }
  }

  syncTypes();
};


 search?.addEventListener("keydown", (event) => {
   if (event.key === "Enter") {
     event.preventDefault();
     activeSearch = search.value.trim();
     initializeMonth();
   } else if (event.key === "Escape" && activeSearch) {
     search.value = "";
     activeSearch = "";
     initializeMonth();
   }
 });
    dateToggle?.addEventListener("click", () => {
      if (!datePicker) return;
      const open = datePicker.hidden;
      datePicker.hidden = !open;
      dateToggle.setAttribute("aria-expanded", String(open));
    });
    dateFrom?.addEventListener("change", () => initializeMonth());
    dateTo?.addEventListener("change", () => initializeMonth());
    dateClear?.addEventListener("click", () => {
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
      initializeMonth();
      dateFrom?.focus();
    });
    const closeDatePickerOnOutsideClick = (event: PointerEvent): void => {
      if (!datePicker?.isConnected) {
        document.removeEventListener("pointerdown", closeDatePickerOnOutsideClick);
      } else if (event.target instanceof Node && !datePicker.contains(event.target) && !dateToggle?.contains(event.target)) {
        datePicker.hidden = true;
        dateToggle?.setAttribute("aria-expanded", "false");
      }
    };
    document.addEventListener("pointerdown", closeDatePickerOnOutsideClick);
    collapseToggle?.addEventListener("click", () => {
      const collapsed = collapseToggle.getAttribute("aria-pressed") !== "true";
      collapseToggle.setAttribute("aria-pressed", String(collapsed));
      collapseToggle.textContent = collapsed ? "Expand all" : "Collapse all";
      list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section").forEach((section) => {
        section.open = !collapsed;
      });
    });
    chips.forEach((chip) => {
      chip.addEventListener("click", () => toggleType(chip.dataset.filter ?? "all"));
    });
    clearBtn.addEventListener("click", () => {
      if (selected.size === 0) {
        selected = new Set(positions);
        syncAccounts();
        return;
      }
      if (search) {
        search.value = "";
      }
      activeSearch = "";
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
      selected = new Set(positions);
      activeTypes = new Set();
      initializeMonth();
      syncTypes();
      syncAccounts();
      search?.focus();
    });

    cards.forEach((card, i) => card.style.setProperty("--i", String(i)));
    const editModal = this.root.querySelector<HTMLDialogElement>("#edit-modal");
    const editModalClose = editModal?.querySelector<HTMLButtonElement>(".edit-modal__close");
    editModalClose?.addEventListener("click", () => editModal?.close());
    editModal?.addEventListener("click", (event) => {
      if (event.target === editModal) {
        editModal.close();
      }
    });

    const updateTransactionCardDensity = (): void => {
      list.querySelectorAll<HTMLElement>(".tx-item").forEach((card) => {
        card.classList.toggle("is-tall", card.offsetHeight >= 180);
      });
    };
    const cardObserver = "ResizeObserver" in window
      ? new ResizeObserver(updateTransactionCardDensity)
      : null;
    this.cleanupDashboard = () => {
      cardObserver?.disconnect();
      document.removeEventListener("pointerdown", closeDatePickerOnOutsideClick);
    };
    const initializeMonth = (): void => {
      cardObserver?.disconnect();
      const from = dateFrom?.value ?? "";
      const to = dateTo?.value ?? "";
      const rangeActive = Boolean(from || to);
      const rawTerm = activeSearch;
      const searchMonths = rawTerm && !rangeActive ? matchingSearchMonths(rawTerm) : [];
      if (rawTerm && !rangeActive && searchMonths.length > 0 && !searchMonths.includes(selectedMonth)) {
        selectedMonth = searchMonths[searchMonths.length - 1];
      }
      pagination.hidden = rangeActive || selected.size === 0 ||
        (Boolean(rawTerm) && searchMonths.length <= 1);
      const earliestTransaction = Object.keys(transactionsByDate).sort()[0];
      renderMonth(rangeActive
        ? rangeDates(from, to, today, earliestTransaction)
        : monthDates(selectedMonth, today));
      monthHeading.textContent = monthLabel(selectedMonth);
      previousMonth.disabled = rawTerm && !rangeActive
        ? !searchMonths.some((month) => month < selectedMonth)
        : selectedMonth <= firstAvailableMonth(today);
      nextMonth.disabled = rawTerm && !rangeActive
        ? !searchMonths.some((month) => month > selectedMonth)
        : selectedMonth >= currentMonth;
      const collapsed = collapseToggle?.getAttribute("aria-pressed") === "true";
      list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section").forEach((section) => {
        section.open = !collapsed;
      });
      updateTransactionCardDensity();
      list.querySelectorAll<HTMLElement>(".tx-item").forEach((card) => cardObserver?.observe(card));
      list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section").forEach((section) => {
        section.addEventListener("toggle", () => {
          if (section.open) {
            animateTransactionItems(
              [...section.querySelectorAll<HTMLElement>(".tx-item")].filter(
                (item) => item.style.display !== "none",
              ),
            );
          }
        });
      });
      list.querySelectorAll<HTMLElement>(".tx-item-shell").forEach((shell) => {
        const card = shell.querySelector<HTMLElement>(".tx-item");
        const action = shell.querySelector<HTMLButtonElement>(".tx-item__swipe-action");
        const hoverZone = shell.querySelector<HTMLElement>(".tx-item__hover-zone");
        if (!card || !action) {
          throw new Error("The transaction drag action is incomplete.");
        }

        action.addEventListener("click", () => openEditModal(card));
        hoverZone?.addEventListener("mouseenter", () => {
          shell.classList.add("is-laptop-hover");
        });
        hoverZone?.addEventListener("mouseleave", () => {
          shell.classList.remove("is-laptop-hover");
        });

        let pointerStart: { x: number; y: number; id: number } | null = null;

        const resetSwipe = (): void => {
          pointerStart = null;
          card.classList.remove("is-swiping");
          shell.classList.remove("is-revealing");
          card.style.removeProperty("--swipe-offset");
        };

        card.addEventListener("pointerdown", (event) => {
          if (
            !event.isPrimary ||
            (event.pointerType === "mouse" && event.button !== 0) ||
            (event.target instanceof Element && event.target.closest("summary"))
          ) {
            return;
          }

          pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
          card.setPointerCapture(event.pointerId);
        });

        card.addEventListener("pointermove", (event) => {
          if (!pointerStart || pointerStart.id !== event.pointerId) {
            return;
          }

          const distanceX = event.clientX - pointerStart.x;
          const distanceY = Math.abs(event.clientY - pointerStart.y);
          if (distanceX < -8 && distanceY < 48) {
            card.classList.add("is-swiping");
            shell.classList.add("is-revealing");
            card.style.setProperty("--swipe-offset", `${Math.max(distanceX, -120)}px`);
          }
        });

        card.addEventListener("pointerup", (event) => {
          if (!pointerStart || pointerStart.id !== event.pointerId) {
            return;
          }

          const distanceX = event.clientX - pointerStart.x;
          const distanceY = Math.abs(event.clientY - pointerStart.y);
          resetSwipe();
          if (distanceX > -72 || distanceY >= 48) {
            return;
          }

          openEditModal(card);
        });

        card.addEventListener("pointercancel", resetSwipe);
      });
      list.querySelectorAll<HTMLElement>(".tx-item__amount").forEach((el) => {
        el.innerHTML = tabular(el.textContent ?? "");
      });
      applyFilters();
    };

    list.addEventListener("animationend", (event) => {
      const item = event.target;
      if (item instanceof HTMLElement && item.classList.contains("tx-item--entering")) {
        item.classList.remove("tx-item--entering");
        item.style.removeProperty("--tx-stagger");
      }
    });
    list.addEventListener("click", (event) => {
      if (event.target instanceof Element) {
        const button = event.target.closest<HTMLElement>(".tx-date-add");
        const date = button?.closest<HTMLElement>(".tx-date-section")?.dataset.date;
        if (date) {
          actionDate = date;
          setMenuOpen(true);
          showToast(`Choose a transaction type for ${formatDateLabel(date)}.`, "info");
          this.root.querySelector<HTMLButtonElement>('.fab-action[data-type="transfer"]')?.focus();
        }
      }
    });
    previousMonth.addEventListener("click", () => {
      if (activeSearch && !dateFrom?.value && !dateTo?.value) {
        const target = matchingSearchMonths(activeSearch)
          .filter((month) => month < selectedMonth)
          .at(-1);
        if (target !== undefined) {
          selectedMonth = target;
          initializeMonth();
        }
        return;
      }
      if (selectedMonth > firstAvailableMonth(today)) {
        selectedMonth -= 1;
        initializeMonth();
      }
    });
    nextMonth.addEventListener("click", () => {
      if (activeSearch && !dateFrom?.value && !dateTo?.value) {
        const target = matchingSearchMonths(activeSearch)
          .find((month) => month > selectedMonth);
        if (target !== undefined) {
          selectedMonth = target;
          initializeMonth();
        }
        return;
      }
      if (selectedMonth < currentMonth) {
        selectedMonth += 1;
        initializeMonth();
      }
    });
    initializeMonth();
  }

    private async signOut(): Promise<void> {
    // Forget the session first, so the page doesn't jump to login before the fade
    this.session = null;
    this.wallets = [];
    this.transactions = [];

    try {
      const { error } = await this.client.auth.signOut();
      if (error) {
        this.message = `Could not log out: ${error.message}`;
      }
    } catch (error) {
      this.message =
        error instanceof Error ? `Could not log out: ${error.message}` : "Could not log out.";
    }

    await transitionWithLoader(() => this.setView("login"));
  }
}

function animateTransactionItems(items: HTMLElement[]): void {
  if (prefersReducedMotion() || items.length === 0) {
    return;
  }

  items.forEach((item, index) => {
    item.classList.remove("tx-item--entering");
    item.style.setProperty("--tx-stagger", `${index * 55}ms`);
    void item.offsetWidth;
    item.classList.add("tx-item--entering");
  });
}

// Formats date string to human-readable uppercase label (e.g. DEC 20, 2026)
function formatDateLabel(dateStr: string): string {
  try {
    const [year, month, day] = dateStr.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return date
      .toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
      .toUpperCase();
  } catch {
    return dateStr;
  }
}

// Gives every digit the same width
function tabular(text: string): string {
  return text.replace(/\d/g, '<span class="digit">$&</span>');
}

function money(value: number, target: number): string {
  const amount = Number.isInteger(target)
    ? Math.round(value).toLocaleString()
    : value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return tabular("₱" + amount);
}

function countUp(): void {
  document.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => {
    const target = Number(el.dataset.count);
    if (target === 0 || prefersReducedMotion()) {
      el.innerHTML = money(target, target);
      return;
    }

    const startAt = performance.now() + Number(el.dataset.delay ?? 0);
    el.innerHTML = money(0, target);
    const tick = (now: number): void => {
      const progress = Math.min(Math.max((now - startAt) / 1200, 0), 1); // 1200 = count time
      el.innerHTML = money(target * (1 - Math.pow(1 - progress, 3)), target);
      if (progress < 1 && el.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

// ===== Loading screen =====
const LOADER_KEY = "icpep-mmcl-loaded";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Makes the browser notice the hidden state first, so the change animates
let scrollTimer: number | undefined;

// Makes the browser notice the hidden state first, so the change animates
function reveal(): void {
  void document.body.offsetHeight;
  document.body.classList.add("site-animate");
  countUp();

  // Bring the scrollbar back after the last piece has appeared
  window.clearTimeout(scrollTimer);
  scrollTimer = window.setTimeout(() => {
    document.documentElement.classList.remove("is-loading");
  }, 1900);
}

async function hideLoader(loader: HTMLElement, fadeMs = 700): Promise<void> {
  loader.style.transitionDuration = fadeMs + "ms";
  loader.classList.add("loaded");
  await wait(fadeMs);
  loader.remove();
  reveal();
}

async function initApp(): Promise<void> {
  if (!app) {
    throw new Error("The app container is missing.");
  }

  if (!supabaseConfig) {
    renderSignInGate(
      app,
      "Supabase is not configured. Add the project URL and public anon key to your environment.",
    );
    return;
  }

  const client = createClient(supabaseConfig.url, supabaseConfig.publicKey);
  await new LedgerApp(app, client).start();
}

// On first load and on reload
async function startSite(): Promise<void> {
  const loader = document.getElementById("loading-screen");
  const isRefresh = performance.getEntriesByType("navigation").some((e) => (e as PerformanceNavigationTiming).type === "reload");
  const firstVisit = !isRefresh && sessionStorage.getItem(LOADER_KEY) === null;
  sessionStorage.setItem(LOADER_KEY, "true");

  // The page is built behind the loading screen
  const pageReady = initApp().catch((error: unknown) => console.error(error));

  if (!loader || prefersReducedMotion()) {
    loader?.remove();
    await pageReady;
    reveal();
    return;
  }

  if (!firstVisit) {
    loader.querySelector("img")?.style.setProperty("transition", "none");
  }
  void loader.offsetWidth;
  document.body.classList.add("site-loaded");

  await Promise.all([pageReady, wait(firstVisit ? 2000 : 150)]);
  await hideLoader(loader, firstVisit ? 700 : 250);
}

// Between screens: fade to black, swap the page, fade out
async function transitionWithLoader(renderAction: () => void): Promise<void> {
  if (prefersReducedMotion()) {
    renderAction();
    reveal();
    return;
  }

  const loader = document.createElement("div");
  loader.id = "loading-screen";
  loader.className = "loaded"; // starts invisible
  loader.innerHTML =
    '<img src="' + asset("assets/logo_cut_mono.png") + '" alt="ICpEP Logo" class="loader-logo" />';
  window.clearTimeout(scrollTimer);
  document.documentElement.classList.add("is-loading");
  document.body.append(loader);
  document.body.classList.add("site-loaded");

  void loader.offsetWidth;
  loader.classList.remove("loaded"); // fade in
  await wait(700);

  document.body.classList.remove("site-animate");
  renderAction();
  await wait(800);
  await hideLoader(loader);
}

const supabaseConfig = readSupabaseConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);

if (document.readyState === "complete") {
  void startSite();
} else {
  window.addEventListener("load", () => void startSite());
}

function renderSignInGate(
  root: HTMLDivElement,
  message: string | null = null,
  onSignIn: (() => void) | null = null,
): void {
  document.documentElement.classList.add("login-active");
  root.innerHTML = `
    <main class="signin-gate">
      <div class="signin-gate__content">
        <h1>Public Ledger [IN DEVELOPMENT]</h1>
        <button class="button button--primary button--wide" id="signin-btn">Sign in</button>
      </div>
    </main>
  `;

  if (message) {
    showToast(message, "error");
  }

  const btn = root.querySelector<HTMLButtonElement>("#signin-btn");
  btn?.addEventListener("click", async () => {
    await transitionWithLoader(() => onSignIn?.());
  });
}

function renderLogin(
  root: HTMLDivElement,
  client: SupabaseClient | null,
  message: string | null,
): void {
  document.documentElement.classList.add("login-active");
  root.innerHTML = `
    <main class="login-layout">
      <section class="login-brand" aria-label="ICpEP-MMCL Ledger">
        <iframe
          class="login-brand__background"
          src="${GRADIENT_URL}"
          title="Gradient by Backgrounds Supply"
          aria-hidden="true"
          tabindex="-1"
          loading="lazy"
          allow="fullscreen"
        ></iframe>
        <a
          class="login-brand__identity"
          href="https://icpepmmcl.github.io/"
          rel="noopener noreferrer"
          aria-label="Visit the ICpEP-MMCL website"
        >
          <img src="${asset("assets/logo_mono.png")}" alt="" />
          <span class="login-brand__name">
            <small>Institute of Computer Engineers of the Philippines</small>
            <small>Mapúa Malayan Colleges Laguna</small>
          </span>
        </a>
        <div class="login-brand__copy">
          <h1>Financial Ledger</h1>
        </div>
        <footer class="login-brand__footer" aria-label="Social links">
          <a href="https://github.com/icpepmmcl" target="_blank" rel="noopener noreferrer" aria-label="GitHub">
            <svg class="social-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
              <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
            </svg>
          </a>
          <a href="https://www.facebook.com/icpepmmcl" target="_blank" rel="noopener noreferrer" aria-label="Facebook">
            <svg class="social-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
              <path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/>
            </svg>
          </a>
        </footer>
      </section>
      <section class="login-content">
        <div class="login-content__inner">
          <h2>Sign in</h2>
          <form id="login-form" class="login-form">
            <label for="email">Email address</label>
            <input id="email" name="email" type="email" autocomplete="username" required ${client ? "" : "disabled"} />
            <label for="password">Password</label>
            <input id="password" name="password" type="password" autocomplete="current-password" required ${client ? "" : "disabled"} />
            <button class="button button--primary button--wide" type="submit" ${client ? "" : "disabled"}>
              <span class="button__spinner" aria-hidden="true"></span>
              <span class="button__label">Sign in</span>
            </button>
          </form>
        </div>
        ${renderSocialLinks("mobile-login-footer login-brand__footer")}
      </section>
    </main>
  `;

  if (message) {
    showToast(message, "error");
  }

  const form = root.querySelector<HTMLFormElement>("#login-form");
  if (!form || !client) {
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const button = form.querySelector<HTMLButtonElement>("button[type='submit']");
    if (!button) {
      throw new Error("The sign-in form is incomplete.");
    }

    dismissErrorToasts();
    setSubmitting(button, true);
    try {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        showToast(error.message, "error");
        setSubmitting(button, false);
      }
      // On success the session change switches to the dashboard, so the
      // button simply stays in its loading state until then.
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Sign-in failed unexpectedly.",
        "error",
      );
      setSubmitting(button, false);
    }
  });
}

function setSubmitting(button: HTMLButtonElement, submitting: boolean): void {
  button.disabled = submitting;
  button.classList.toggle("is-loading", submitting);
  button.setAttribute("aria-busy", String(submitting));
  const label = button.querySelector<HTMLElement>(".button__label");
  if (label) {
    label.textContent = submitting ? "Signing in…" : "Sign in";
  }
}

function renderSocialLinks(className: string): string {
  return `
    <footer class="${className}" aria-label="Social links">
      <a href="https://github.com/icpepmmcl" target="_blank" rel="noopener noreferrer" aria-label="GitHub">
        <svg class="social-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
          <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>
        </svg>
      </a>
      <a href="https://www.facebook.com/icpepmmcl" target="_blank" rel="noopener noreferrer" aria-label="Facebook">
        <svg class="social-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
          <path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/>
        </svg>
      </a>
    </footer>
  `;
}

// ===== Toasts =====
type ToastType = "error" | "info";

function getToastRegion(container: HTMLElement = document.body): HTMLDivElement {
  let region = container === document.body
    ? document.querySelector<HTMLDivElement>("#toast-region")
    : container.querySelector<HTMLDivElement>(".toast-region");
  if (!region) {
    region = document.createElement("div");
    region.className = "toast-region";
    if (container === document.body) {
      region.id = "toast-region";
      container.append(region);
    } else {
      region.classList.add("toast-region--dialog");
      if (typeof region.showPopover === "function") {
        region.setAttribute("popover", "manual");
      }
      container.prepend(region);
      if (region.hasAttribute("popover")) {
        region.showPopover();
      }
    }
  }
  return region;
}

// Errors stay until the person closes them. Other toasts close on their own,
// after longer for longer text, and pause while hovered or focused.
function showToast(message: string, type: ToastType = "info", container?: HTMLElement): void {
  const region = getToastRegion(container);
  const alreadyShown = [...region.querySelectorAll<HTMLElement>(".toast")].some(
    (toast) => toast.dataset.message === message && !toast.dataset.dismissing,
  );
  if (alreadyShown) {
    return;
  }

  const toast = document.createElement("div");
  toast.className = `toast toast--${type}`;
  toast.dataset.message = message;
  toast.setAttribute("role", type === "error" ? "alert" : "status");

  const text = document.createElement("p");
  text.className = "toast__text";
  text.textContent = message;

  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast__close";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";

  toast.append(text, close);
  region.append(toast);
  requestAnimationFrame(() => toast.classList.add("toast--visible"));

  let timer: number | undefined;
  let remaining = Math.max(4000, message.length * 70);
  let startedAt = 0;

  const dismiss = (): void => {
    if (toast.dataset.dismissing) return;
    toast.dataset.dismissing = "true";
    window.clearTimeout(timer);
    toast.classList.remove("toast--visible");
    toast.addEventListener("transitionend", () => toast.remove(), { once: true });
    window.setTimeout(() => toast.remove(), 400);
  };

  const startTimer = (): void => {
    startedAt = Date.now();
    timer = window.setTimeout(dismiss, remaining);
  };

  const pauseTimer = (): void => {
    window.clearTimeout(timer);
    remaining -= Date.now() - startedAt;
  };

  close.addEventListener("click", dismiss);
  toast.addEventListener("toast:dismiss", dismiss);

  if (type !== "error") {
    toast.addEventListener("mouseenter", pauseTimer);
    toast.addEventListener("mouseleave", startTimer);
    toast.addEventListener("focusin", pauseTimer);
    toast.addEventListener("focusout", startTimer);
    startTimer();
  }
}

function dismissErrorToasts(): void {
  document
    .querySelectorAll<HTMLElement>(".toast--error")
    .forEach((toast) => toast.dispatchEvent(new Event("toast:dismiss")));
}

function asset(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`;
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, {
        scope: import.meta.env.BASE_URL,
      })
      .catch((error: unknown) => {
        console.error("Could not register the app service worker.", error);
      });
  });
}