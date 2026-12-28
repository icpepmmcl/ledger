import { addAccountWallet, availableAccountPositions, createAccount, escapeHtml, visibleAccountPositions, ZERO_BALANCE_ERROR, type Wallet } from "./accounts";
import type { Catalog } from "./catalog";
import { LedgerRequestError, type Ledger, type LedgerAction, type LedgerSnapshot } from "./ledger-api";
import { animateDisclosures, isEmptySpace, setDisclosures } from "./disclosure";
import { LedgerSync } from "./ledger-sync";
import { prefersReducedMotion, tabular } from "./loading";
import { formatAmount } from "./money";
import { dismissToast, showToast } from "./notifications";
import { asset, GRADIENT_URL, renderSocialLinks } from "./shared-ui";
import { EARLIEST_LEDGER_DATE, firstAvailableMonth, formatDateLabel, ledgerToday, millisecondsUntilLedgerTomorrow, monthDates, monthIndex, monthLabel, parseLedgerDate, rangeDates, transactionDateBounds } from "./transaction-calendar";
import { formatTransactionAmount, RECEIPT_LINK_ICON, renderTransactionHistory, renderTransactionVoid, voidEditCount, type Transaction } from "./transaction-history";
import { createPickerPopup, renderSearchPicker, renderTransactionPicker, setupSearchPicker, setupTransactionPicker } from "./transaction-picker";
import { ReceiptCache, receiptTransactions, setupReceiptViewer } from "./receipt-viewer";
import { matchesTransactionSearch, matchingSearchMonths } from "./transaction-search";
import { createTransaction, editTransaction, editTransactionCategory, editTransactionDate, editTransactionNote, editTransactionTitle, expenseTransactionWallets, transactionCategories, transactionWallets } from "./transactions";
import { MAX_RECEIPT_BYTES, RECEIPT_TYPES, RECEIPT_UPLOAD_ERROR } from "./receipt-validation";
import { collectionProjection, findMember, isOpenCollection, membersError, membersGoal, parseMemberNames, renderCollection, type Collection, type CollectionMember } from "./collections";
import { TransactionReceiptCreation } from "./transaction-receipt";
import { explainBalanceError } from "./wallet-history";
import { renderRecordsButton, renderRecordsModal, setupRecords } from "./records";
import { renderPastBar, renderPastButton, renderPastModal, setupPastView, snapshotAsOf } from "./past-view";
import { renderPasswordModal, setupPasswordModal, type ChangePassword } from "./change-password";
import { groupByCollection, groupCountLabel, groupSummary, isGroupRun } from "./transaction-groups";

// The label sits in its own span so the icon and the visually hidden text can change separately.
function setCollapseLabel(toggle: HTMLElement, collapsed: boolean): void {
  const label = toggle.querySelector<HTMLElement>(".tx-collapse-toggle__label");
  if (label) label.textContent = collapsed ? "Expand all" : "Collapse all";
}

type DashboardViewState = {
  selectedMonth: number;
  selectedPositions: string[] | null;
  activeTypes: string[];
  activeSearch: string;
  searchValue: string;
  dateFrom: string;
  dateTo: string;
  collapsed: boolean;
  openDates: Record<string, boolean>;
  scrollX: number;
  scrollY: number;
  dashboardScroll: number;
  focusSelector: string | null;
  selection: [number, number] | null;
};

const MEMBER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';

const LIVE_ERROR = "Live updates are disconnected. The ledger may be out of date.";
const REFRESH_ERROR = "Could not refresh the ledger. Retrying automatically.";
const OFFLINE_LOCKED = "You are offline. Editing is locked until you reconnect.";
const OFFLINE_VIEW = "You are offline. The ledger may be out of date.";
// Controls that open a change. Every change is then saved by a form in a dialog.
const EDIT_OPENERS = ".fab, .repeat-fab, .account-card__menu-toggle, .tx-date-add, #collection-add, .tx-item__swipe-action";
// Picker value for sponsor income; member IDs are UUIDs, and requests send an empty ID instead.
const SPONSOR = "sponsor";
type SearchPicker = ReturnType<typeof setupSearchPicker>;

function payerOptions(collection: Collection | undefined, expense = false): { value: string; label: string }[] {
  if (!collection?.members?.length) return [];
  return [
    ...(collection.acceptsSponsors && !expense ? [{ value: SPONSOR, label: "Sponsor" }] : []),
    ...collection.members.map((member) => ({ value: member.id, label: member.name })),
  ];
}

// Income asks who paid. An expense can name who money was returned to.
function labelPersonField(field: HTMLElement, expense: boolean, open: boolean): void {
  field.querySelector("label")!.innerHTML = expense ? 'Returned to <span class="form-optional">optional</span>'
    : open ? 'Person <span class="form-optional">optional</span>' : "Person";
  field.querySelector("input")!.placeholder = open ? "Search or type a new name" : "Search a name";
  field.querySelector<HTMLElement>(".account-form__hint")!.hidden = !expense;
}

// The person part of a request: a listed person, a sponsor (empty ID), or a newly typed name.
function payerLink(picker: SearchPicker, members: readonly CollectionMember[]): { memberId?: string; memberName?: string } {
  const value = picker.value();
  if (value) return { memberId: value === SPONSOR ? "" : value };
  const name = picker.text();
  if (!name) return {};
  const existing = findMember(members, name);
  return existing ? { memberId: existing.id } : { memberName: name };
}

export class Dashboard {
  // The ledger as last loaded. The fields below show it, or a past day of it.
  private live!: LedgerSnapshot;
  private pastDate: string | null = null;
  private wallets: Wallet[] = [];
  private transactions: Transaction[] = [];
  private collections: Collection[] = [];
  private collectionsEnabled = false;
  private collectionGoalsOptional = false;
  private collectionLifecycleEnabled = false;
  private collectionMembersEnabled = false;
  private collectionOpenAmountsEnabled = false;
  private collectionExpensesEnabled = false;
  private collectionReturnsEnabled = false;
  private totalSlide: "current" | "projected" = "current";
  private officerPosition: string | undefined;
  private cleanupDashboard: (() => void) | null = null;
  private canWrite = false;
  private voidEnabled = false;
  private receiptsEnabled = false;
  private transactionReceiptCreationEnabled = false;
  private categoryEditsEnabled = false;
  private titleEditsEnabled = false;
  private notesEnabled = false;
  private dateEditsEnabled = false;
  private flagsEnabled = false;
  private active = false;
  private saving = false;
  private sync: LedgerSync<LedgerSnapshot> | null = null;
  private stopWatching: (() => void) | null = null;
  private cleanupSync: (() => void) | null = null;
  private captureViewState: (() => DashboardViewState) | null = null;
  private readonly requestIds = new Map<string, string>();
  // Kept across redraws; a new sign-in makes a new dashboard, so it starts empty.
  private readonly receiptCache = new ReceiptCache((id, versionId) => this.ledger.getReceipt(id, versionId));

  constructor(
    private readonly root: HTMLDivElement,
    private readonly onSignOut: () => Promise<void>,
    private readonly catalog: Catalog,
    private readonly ledger: Ledger,
    snapshot: LedgerSnapshot,
    private readonly changePassword: ChangePassword,
    private readonly mockMode = false,
    // Only the mock ledger can be filled with random records.
    private readonly addMockData: (() => Promise<LedgerSnapshot>) | null = null,
  ) {
    this.setSnapshot(snapshot);
  }

  private setSnapshot(live: LedgerSnapshot): void {
    this.live = live;
    const snapshot = this.pastDate ? snapshotAsOf(live, this.pastDate) : live;
    this.wallets = snapshot.wallets;
    this.transactions = snapshot.transactions;
    this.collections = snapshot.collections ?? [];
    this.collectionsEnabled = snapshot.collectionsEnabled === true;
    this.collectionGoalsOptional = snapshot.collectionGoalsOptional === true;
    this.collectionLifecycleEnabled = snapshot.collectionLifecycleEnabled === true;
    this.collectionMembersEnabled = snapshot.collectionMembersEnabled === true;
    this.collectionOpenAmountsEnabled = snapshot.collectionOpenAmountsEnabled === true;
    this.collectionExpensesEnabled = snapshot.collectionExpensesEnabled === true;
    this.collectionReturnsEnabled = snapshot.collectionReturnsEnabled === true;
    this.officerPosition = snapshot.officerPosition;
    this.canWrite = snapshot.canWrite;
    this.voidEnabled = snapshot.voidEnabled;
    this.receiptsEnabled = snapshot.receiptsEnabled === true;
    this.transactionReceiptCreationEnabled = snapshot.transactionReceiptCreationEnabled === true;
    this.categoryEditsEnabled = snapshot.categoryEditsEnabled === true;
    this.titleEditsEnabled = snapshot.titleEditsEnabled === true;
    this.notesEnabled = snapshot.notesEnabled === true;
    this.dateEditsEnabled = snapshot.dateEditsEnabled === true;
    this.flagsEnabled = snapshot.flagsEnabled === true;
  }

  private async save(action: LedgerAction, payload: Record<string, unknown>, form: HTMLFormElement, modal: HTMLDialogElement): Promise<boolean> {
    if (this.saving) return false;
    if (!this.canWrite) {
      showToast("Your officer position cannot change the ledger.", "error", modal);
      return false;
    }
    const signature = JSON.stringify([action, payload]);
    const requestId = this.requestIds.get(signature) ?? crypto.randomUUID();
    this.requestIds.set(signature, requestId);
    this.saving = true;
    this.sync?.request();
    form.inert = true;
    form.setAttribute("aria-busy", "true");
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const previousLabel = submit.textContent;
    submit.textContent = "Saving…";
    const close = modal.querySelector<HTMLButtonElement>(".edit-modal__close")!;
    close.disabled = true;
    const editKind = modal.querySelector<HTMLElement>(".edit-kind");
    if (editKind) editKind.inert = true;
    const preventCancel = (event: Event): void => event.preventDefault();
    modal.addEventListener("cancel", preventCancel);
    try {
      const snapshot = await this.ledger.apply(requestId, action, payload);
      this.requestIds.delete(signature);
      if (!this.active || !modal.isConnected) return false;
      this.setSnapshot(snapshot);
      return true;
    } catch (error) {
      if (!(error instanceof LedgerRequestError)) console.error("Could not confirm the ledger change.", error);
      if (this.active && modal.isConnected) {
        showToast(error instanceof LedgerRequestError
          ? explainBalanceError(error.message, this.wallets, this.transactions, action, payload)
          : "Could not confirm the change. Retry without changing the form.", "error", modal);
      }
      return false;
    } finally {
      this.saving = false;
      form.inert = false;
      form.removeAttribute("aria-busy");
      submit.textContent = previousLabel;
      close.disabled = false;
      if (editKind) editKind.inert = false;
      modal.removeEventListener("cancel", preventCancel);
    }
  }

  private async fillWithMockData(): Promise<void> {
    if (this.saving || !this.addMockData) return;
    this.saving = true;
    try {
      const before = this.live.transactions.length;
      const snapshot = await this.addMockData();
      if (!this.active) return;
      const viewState = this.captureViewState?.();
      this.setSnapshot(snapshot);
      this.cleanupDashboard?.();
      this.renderDashboard(undefined, viewState);
      showToast(`Added ${snapshot.transactions.length - before} mock transactions.`, "info");
    } catch (error) {
      console.error("Could not add mock transactions.", error);
      showToast("Could not add mock transactions.", "error");
    } finally {
      this.saving = false;
    }
  }

  render(): void {
    this.cleanupDashboard?.();
    this.active = true;
    this.renderDashboard();
    if (!this.sync) this.startSync();
  }

  destroy(): void {
    this.active = false;
    this.cleanupDashboard?.();
    this.cleanupDashboard = null;
    this.captureViewState = null;
    this.sync?.stop();
    this.sync = null;
    this.stopWatching?.();
    this.stopWatching = null;
    this.cleanupSync?.();
    this.cleanupSync = null;
    dismissToast(LIVE_ERROR);
    dismissToast(REFRESH_ERROR);
    dismissToast(OFFLINE_LOCKED);
    dismissToast(OFFLINE_VIEW);
  }

  private startSync(): void {
    const sync = new LedgerSync(
      () => this.ledger.load(),
      () => !this.active || !navigator.onLine || this.saving || Boolean(this.root.querySelector(
        "dialog[open], .fab-menu.is-open, #tx-date-picker:not([hidden]), .account-card__menu:not([hidden])",
      )),
      (snapshot) => {
        if (JSON.stringify(snapshot) === JSON.stringify(this.pastDate ? this.live : {
          canWrite: this.canWrite, voidEnabled: this.voidEnabled, receiptsEnabled: this.receiptsEnabled,
          transactionReceiptCreationEnabled: this.transactionReceiptCreationEnabled, categoryEditsEnabled: this.categoryEditsEnabled,
          titleEditsEnabled: this.titleEditsEnabled, dateEditsEnabled: this.dateEditsEnabled, notesEnabled: this.notesEnabled,
          collectionsEnabled: this.collectionsEnabled, collectionGoalsOptional: this.collectionGoalsOptional,
          collectionLifecycleEnabled: this.collectionLifecycleEnabled,
          collectionMembersEnabled: this.collectionMembersEnabled,
          collectionOpenAmountsEnabled: this.collectionOpenAmountsEnabled,
          collectionExpensesEnabled: this.collectionExpensesEnabled,
          collectionReturnsEnabled: this.collectionReturnsEnabled, collections: this.collections,
          ...(this.officerPosition ? { officerPosition: this.officerPosition } : {}),
          wallets: this.wallets, transactions: this.transactions,
          ...(this.flagsEnabled ? { flagsEnabled: true } : {}),
        })) return;
        const viewState = this.captureViewState?.();
        this.setSnapshot(snapshot);
        this.cleanupDashboard?.();
        this.renderDashboard(undefined, viewState);
      },
      (error) => {
        console.error("Could not refresh the ledger.", error);
        showToast(REFRESH_ERROR, "error");
      },
      () => dismissToast(REFRESH_ERROR),
    );
    this.sync = sync;
    this.stopWatching = this.ledger.watch(
      () => {
        const modal = this.root.querySelector<HTMLDialogElement>("dialog[open]");
        if (modal && !this.saving) {
          showToast("The ledger changed. This form will stay open; updates appear after you close it.", "info", modal);
        }
        sync.request();
      },
      () => {
        dismissToast(LIVE_ERROR);
        sync.request();
      },
      (error) => {
        console.error("Ledger live updates disconnected.", error);
        // The offline notice already explains a dropped connection.
        if (navigator.onLine) showToast(LIVE_ERROR, "error");
      },
    );
    const resume = (): void => queueMicrotask(() => sync.resume());
    const refreshVisible = (): void => {
      if (!document.hidden) sync.request();
    };
    document.addEventListener("click", resume);
    document.addEventListener("keydown", resume);
    document.addEventListener("close", resume, true);
    document.addEventListener("visibilitychange", refreshVisible);
    const openDialog = (): HTMLDialogElement | undefined =>
      this.root.querySelector<HTMLDialogElement>("dialog[open]") ?? undefined;
    const offlineMessage = (): string => this.canWrite ? OFFLINE_LOCKED : OFFLINE_VIEW;
    const goOffline = (): void => {
      this.root.classList.add("is-offline");
      dismissToast(LIVE_ERROR);
      dismissToast(REFRESH_ERROR);
      showToast(offlineMessage(), "error", openDialog());
    };
    const goOnline = (): void => {
      this.root.classList.remove("is-offline");
      dismissToast(OFFLINE_LOCKED);
      dismissToast(OFFLINE_VIEW);
      showToast("You are back online. Refreshing the ledger.", "info", openDialog());
      sync.request();
    };
    // Captured on the root, so these run before the handlers that would open or save a change.
    const lockEdits = (event: Event): void => {
      if (navigator.onLine || !(event.target instanceof Element)) return;
      if (event.type === "click" && !event.target.closest(EDIT_OPENERS)) return;
      event.preventDefault();
      event.stopPropagation();
      showToast(offlineMessage(), "error", openDialog());
    };
    this.root.addEventListener("click", lockEdits, true);
    this.root.addEventListener("submit", lockEdits, true);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    if (!navigator.onLine) goOffline();
    this.cleanupSync = () => {
      this.root.removeEventListener("click", lockEdits, true);
      this.root.removeEventListener("submit", lockEdits, true);
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
      this.root.classList.remove("is-offline");
      document.removeEventListener("click", resume);
      document.removeEventListener("keydown", resume);
      document.removeEventListener("close", resume, true);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }

  // Opens the dashboard as it was on a past date, or today's with null.
  private showDate(date: string | null): void {
    this.pastDate = date;
    this.setSnapshot(this.live);
    this.cleanupDashboard?.();
    this.renderDashboard();
    this.root.querySelector("#past-bar")?.classList.add("past-bar--entering");
    window.scrollTo(0, 0);
    this.root.querySelector<HTMLElement>(date ? "#past-exit" : "#past-open")?.focus({ preventScroll: true });
  }

  // The newest recorded entry that still stands; opening balances are not something to repeat.
  private lastRecorded(): Transaction | undefined {
    return [...this.transactions].reverse().find((entry) =>
      !entry.void && entry.category?.toLocaleLowerCase() !== "initial balance");
  }

  private renderDashboard(initialDate?: string, viewState?: DashboardViewState): void {
    const grandTotal = this.wallets.reduce((sum, w) => sum + Math.round(w.balance * 100), 0) / 100;
    const hasProjection = this.collectionsEnabled && this.collections.some((collection) => !collection.archived && collection.target !== null);
    if (!hasProjection) this.totalSlide = "current";
    const visiblePositions = visibleAccountPositions(this.wallets);
    const positions = visiblePositions;
    const availablePositions = availableAccountPositions(this.wallets, this.catalog);
    const walletTypes = this.catalog.walletTypes;
    const availableWallets = transactionWallets(this.wallets);
    const transactionsByDate = this.transactions.reduce((acc, transaction) => {
        (acc[transaction.date] = acc[transaction.date] || []).push(transaction);
        return acc;
      }, {} as Record<string, Transaction[]>);
    const transactionsById = new Map(this.transactions.map((transaction) => [transaction.id, transaction]));
    const lastDay = (now?: Date): Date => this.pastDate ? parseLedgerDate(this.pastDate) : ledgerToday(now);
    let today = lastDay();
    let currentMonth = monthIndex(today);
    let selectedMonth = viewState?.selectedMonth ?? (initialDate
      ? Number(initialDate.slice(0, 4)) * 12 + Number(initialDate.slice(5, 7)) - 1
      : currentMonth);
    let todayKey = monthDates(currentMonth, today)[0];
    const transactionDates = Object.keys(transactionsByDate);
    const recordedBounds = transactionDateBounds(transactionDates.filter((date) => date >= EARLIEST_LEDGER_DATE && date <= todayKey));
    const dateBounds = recordedBounds ?? { min: EARLIEST_LEDGER_DATE, max: todayKey };
    const dateBoundsAttributes = `min="${escapeHtml(dateBounds.min)}" max="${escapeHtml(dateBounds.max)}"`;

    this.root.innerHTML = `
      <div class="dashboard${this.canWrite ? "" : " dashboard--readonly"}${this.pastDate ? " dashboard--past" : ""}">
        ${this.mockMode ? '<div class="mock-banner" role="status">Mock ledger &mdash; changes are temporary. The official database is not connected.</div>' : ""}
        <nav class="top-nav">
          <img class="top-nav__logo" src="${asset("assets/logo_cut_red.png")}" alt="ICpEP-MMCL" />
          ${renderSocialLinks("top-nav__social")}
          <span class="top-nav__identity">${this.officerPosition ? `Logged in as ${escapeHtml(this.officerPosition)}` : "Logged in as officer"} · <button class="top-nav__password" type="button" id="password-open">Change password</button></span>
          <button class="button button--primary" type="button" id="logout-btn">Log out</button>
        </nav>
        <div class="grand-total-card">
          <div class="gradient-bg">
            <video
              class="gradient-bg__video"
              src="${GRADIENT_URL}"
              aria-hidden="true"
              autoplay
              muted
              loop
              playsinline
            ></video>
          </div>
          ${hasProjection ? `<div class="grand-total__slides" role="group" aria-label="Balance views" data-active-slide="${this.totalSlide}">
              <button type="button" class="grand-total__slide-control" data-total-slide="current" aria-label="Show grand total" aria-pressed="${this.totalSlide === "current"}"></button>
              <button type="button" class="grand-total__slide-control" data-total-slide="projected" aria-label="Show projected amount" aria-pressed="${this.totalSlide === "projected"}"></button>
            </div>` : ""}
          <div class="grand-total-card__content${hasProjection ? " grand-total-card__content--slides" : ""}">
            <div class="grand-total__panel" data-total-panel="current"${this.totalSlide !== "current" ? " hidden" : ""}>
              <div class="grand-total__label">Grand Total</div>
              <p class="grand-total__amount" data-count="${grandTotal}" data-delay="250">₱${formatAmount(grandTotal)}</p>
            </div>
            ${hasProjection ? `<div class="grand-total__panel" data-total-panel="projected"${this.totalSlide !== "projected" ? " hidden" : ""}>
              <div class="grand-total__label">Projected Amount</div>
              <p class="grand-total__amount">₱${formatAmount(collectionProjection(this.collections, this.transactions, grandTotal))}</p>
              <p class="grand-total__projection">If active goals are met, with no other balance changes.${this.collections.some((collection) => !collection.archived && collection.target === null) ? " Collections without goals are excluded." : ""}</p>
            </div>` : ""}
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
              <p class="empty-state__hint">${this.canWrite ? "Add an account with the + button to get started." : "No accounts have been recorded."}</p>
            </div>
            `
              : ""}
            ${visiblePositions
              .map(
                (position, index) => `
              <div class="account-card-wrap">
              <button class="account-card" type="button" data-position="${escapeHtml(position)}" aria-pressed="true">
                <span class="account-card__position">${escapeHtml(position)}</span>
                <span class="account-card__wallets">
                ${this.wallets.filter((w) => w.position === position && !w.inactive)
                  .map(
                    (w) => `
                    <span class="account-card__wallet">
                      <span class="account-card__name">${escapeHtml(w.type)}</span>
                      <span class="account-card__balance" data-count="${w.balance}" data-delay="700">₱${formatAmount(w.balance)}</span>
                    </span>
                  `,
                  )
                  .join("")}
                </span>
              </button>
              <button class="account-card__menu-toggle" type="button" aria-label="Actions for ${escapeHtml(position)}" aria-haspopup="menu" aria-expanded="false" aria-controls="account-menu-${index}">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
              </button>
              <div class="account-card__menu" id="account-menu-${index}" role="menu" hidden>
                <button class="account-card__manage" type="button" role="menuitem" data-position="${escapeHtml(position)}">Manage wallets</button>
              </div>
              </div>
            `,
              )
              .join("")}
          </div>
        </section>

        ${this.collectionsEnabled ? `<section class="collections" aria-labelledby="collections-title">
          <div class="collection-section__header">
            <h2 id="collections-title">Collections</h2>
            ${this.canWrite ? '<button type="button" class="filter-chip" id="collection-add">Add collection</button>' : ""}
          </div>
          <div class="collections__list">${this.collections.map((collection, index) => renderCollection(collection, this.transactions, this.canWrite, index, this.collectionLifecycleEnabled)).join("") || '<p class="accounts__hint">No collections yet.</p>'}</div>
        </section>` : ""}

        <section class="transactions">
          <div class="transactions__header">
            <h2>Transactions</h2>
            <div class="tx-search-controls" ${this.transactions.length === 0 ? "hidden" : ""}>
              <div class="tx-search-box">
                <input type="text" id="tx-search" placeholder="Search or type a date..." />
                <button class="tx-date-toggle" type="button" id="tx-date-toggle" aria-label="Filter by date range" aria-expanded="false">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M7 2v3M17 2v3M3 9h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2Z"/>
                  </svg>
                </button>
              </div>
              <div class="tx-date-picker" id="tx-date-picker" hidden>
                <label>From<input type="date" id="tx-date-from" ${dateBoundsAttributes} /></label>
                <label>To<input type="date" id="tx-date-to" ${dateBoundsAttributes} /></label>
                <button type="button" id="tx-date-clear">Clear</button>
              </div>
            </div>
          </div>
          <div class="transactions__filters" ${this.transactions.length === 0 ? "hidden" : ""}>
            <div class="transactions__chips">
              <button class="filter-chip active" data-filter="all" aria-pressed="true">All</button>
              <button class="filter-chip" data-filter="income">Income</button>
              <button class="filter-chip" data-filter="expense">Expense</button>
              <button class="filter-chip" data-filter="transfer">Transfer</button>
            </div>
            <div class="transactions__view-controls">
              <button class="tx-collapse-toggle" type="button" id="tx-collapse-toggle" aria-pressed="false" title="Collapse or expand every date section">
                <svg class="tx-collapse-toggle__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 6 5 5 5-5"/><path d="m7 13 5 5 5-5"/></svg>
                <span class="tx-collapse-toggle__label">Collapse all</span>
              </button>
              ${renderPastButton(this.pastDate)}
              ${renderRecordsButton()}
            </div>
          </div>
          <div class="transactions__list" id="tx-list" data-density="compact">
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

        ${this.canWrite && this.lastRecorded() ? `<button class="repeat-fab" type="button" id="repeat-last" aria-label="Repeat last action" title="Repeat last action">
          <span class="repeat-fab__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg></span>
        </button>` : ""}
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
            ${this.addMockData ? '<button class="fab-action" type="button" data-action="mock">Mock Transactions</button>' : ""}
            ${availableWallets.length >= 2 ? '<button class="fab-action" type="button" data-action="transaction" data-type="transfer">Transfer</button>' : ""}
            ${visiblePositions.length > 0 ? `
              <button class="fab-action" type="button" data-action="transaction" data-type="income">Add Income</button>
              <button class="fab-action" type="button" data-action="expense" data-type="expense">Add Expense</button>
            ` : ""}
          </div>
        </div>
        <dialog class="edit-modal" id="edit-modal" aria-labelledby="edit-modal-title">
          <div class="edit-modal__header">
            <h2 id="edit-modal-title">Edit transaction</h2>
            <button class="edit-modal__close" type="button" aria-label="Close edit dialog">×</button>
          </div>
          <div class="edit-kind" role="group" aria-label="What to edit">
            <button type="button" class="edit-kind__option" id="edit-kind-amount" aria-pressed="true">Amount</button>
            ${this.titleEditsEnabled ? '<button type="button" class="edit-kind__option" id="edit-kind-title" aria-pressed="false">Title</button>' : ""}
            ${this.dateEditsEnabled ? '<button type="button" class="edit-kind__option" id="edit-kind-date" aria-pressed="false">Date</button>' : ""}
            <button type="button" class="edit-kind__option" id="edit-kind-category" aria-pressed="false">Category</button>
            ${this.receiptsEnabled ? '<button type="button" class="edit-kind__option" id="edit-kind-receipt" aria-pressed="false">Receipt</button>' : ""}
            ${this.notesEnabled ? '<button type="button" class="edit-kind__option" id="edit-kind-note" aria-pressed="false">Note</button>' : ""}
          </div>
          <form class="account-form" id="edit-form">
            <div class="account-form__field">
              <label for="edit-amount">New total</label>
              <div class="amount-input">
                <span aria-hidden="true">₱</span>
                <input id="edit-amount" type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="New total in PHP" aria-describedby="edit-amount-hint" required />
              </div>
              <span class="account-form__hint" id="edit-amount-hint">Enter the new total, not the change.</span>
            </div>
            <div class="account-form__field">
              <label for="edit-reason">Reason</label>
              <input id="edit-reason" type="text" maxlength="500" placeholder="e.g. Corrected receipt" required />
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Save edit</button>
          </form>
          <form class="account-form" id="edit-date-form" hidden>
            <div class="account-form__field">
              <label for="edit-date">Date</label>
              <input id="edit-date" type="date" min="${EARLIEST_LEDGER_DATE}" max="${todayKey}" required />
              <span class="account-form__hint">Moves the transaction to this date. Existing receipts stay in their original Drive month folder.</span>
            </div>
            <div class="account-form__field">
              <label for="edit-date-reason">Reason</label>
              <input id="edit-date-reason" type="text" maxlength="500" placeholder="e.g. Recorded on the wrong day" required />
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Save date</button>
          </form>
          <form class="account-form" id="edit-title-form" hidden>
            <div class="account-form__field">
              <label for="edit-title">Title</label>
              <input id="edit-title" type="text" maxlength="200" required />
            </div>
            <div class="account-form__field">
              <label for="edit-title-reason">Reason</label>
              <input id="edit-title-reason" type="text" maxlength="500" placeholder="e.g. Corrected description" required />
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Save title</button>
          </form>
          <form class="account-form" id="edit-note-form" hidden>
            <div class="account-form__field">
              <label for="edit-note">Note</label>
              <textarea id="edit-note" rows="3" maxlength="500"></textarea>
              <span class="account-form__hint">Leave blank to remove the note.</span>
            </div>
            <div class="account-form__field">
              <label for="edit-note-reason">Reason</label>
              <input id="edit-note-reason" type="text" maxlength="500" placeholder="e.g. Added payment details" required />
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Save note</button>
          </form>
          <form class="account-form" id="edit-category-form" hidden>
            <div class="account-form__field">
              <label for="edit-category">Category</label>
              <input id="edit-category" type="text" maxlength="100" list="edit-category-options" placeholder="Leave blank to remove category" />
              <datalist id="edit-category-options">
                ${transactionCategories(this.transactions).map((category) => `<option value="${escapeHtml(category)}"></option>`).join("")}
              </datalist>
              <span class="account-form__hint">Leave blank to remove the category.</span>
            </div>
            <div class="account-form__field">
              <label for="edit-category-reason">Reason</label>
              <input id="edit-category-reason" type="text" maxlength="500" placeholder="e.g. Corrected classification" required />
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Save category</button>
          </form>
          <form class="account-form" id="receipt-form" hidden>
            <div class="account-form__field" id="receipt-file-field">
              <span class="receipt-file-label">Receipt file</span>
              <input id="receipt-file" class="receipt-file-input" type="file"
                accept="image/jpeg,image/png,image/webp" aria-label="Receipt file" aria-describedby="receipt-file-hint" />
              <label class="receipt-dropzone" id="receipt-dropzone" for="receipt-file">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 16V4m-4 4 4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
                </svg>
                <span>Drag and drop a receipt, or <strong>browse files</strong></span>
                <small id="receipt-file-name" aria-live="polite">No file selected</small>
              </label>
              <input id="receipt-camera" class="receipt-file-input" type="file" accept="image/*" capture="environment" tabindex="-1" aria-hidden="true" />
              <label class="button receipt-camera" for="receipt-camera">Take a photo</label>
              <span class="account-form__hint" id="receipt-file-hint">JPEG, PNG or WebP, up to 10 MB.</span>
            </div>
            <div class="account-form__field" id="receipt-reason-field" hidden>
              <label for="receipt-reason">Reason for change</label>
              <input id="receipt-reason" type="text" maxlength="500" placeholder="e.g. Replaced an incorrect receipt" />
            </div>
            <p class="account-form__hint">The previous receipt is kept in Drive. This change appears in edit history.</p>
            ${this.mockMode ? '<p class="account-form__hint">Mock mode: files stay in memory and are not uploaded to Google Drive.</p>' : ""}
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit">Save receipt</button>
            <div class="receipt-upload-progress" role="progressbar" aria-label="Receipt upload" aria-valuemin="0"
              aria-valuemax="100" tabindex="-1" hidden><span class="receipt-upload-progress__text"><span class="receipt-upload-progress__label" aria-live="polite">Uploading receipt…</span><small class="receipt-upload-progress__hint">Keep this window open until it finishes.</small></span></div>
          </form>
        </dialog>
        <dialog class="edit-modal" id="transaction-actions-modal" aria-labelledby="transaction-actions-title">
          <div class="edit-modal__header">
            <h2 id="transaction-actions-title">Transaction actions</h2>
            <button class="edit-modal__close" type="button" aria-label="Close transaction actions">×</button>
          </div>
          <div class="transaction-actions">
            <button class="transaction-actions__option" type="button" id="action-edit">
              <span><strong>Edit transaction</strong><small>${this.categoryEditsEnabled ? `Edit the amount${this.titleEditsEnabled ? ", title" : ""} or category${this.receiptsEnabled ? ", or manage a receipt" : ""}` : this.receiptsEnabled ? "Correct the amount or manage a receipt" : "Correct the amount and add a reason"}</small></span><span aria-hidden="true">›</span>
            </button>
            <button class="transaction-actions__option" type="button" id="action-repeat">
              <span><strong>Record again</strong><small>Same title and amount, with a new receipt</small></span><span aria-hidden="true">›</span>
            </button>
            ${this.collectionsEnabled ? `<button class="transaction-actions__option" type="button" id="action-collection" hidden>
              <span><strong>Add to collection</strong><small>Link this income to a collection</small></span><span aria-hidden="true">›</span>
            </button>` : ""}
            ${this.flagsEnabled ? `<button class="transaction-actions__option transaction-actions__option--flag" type="button" id="action-flag">
              <span><strong>Flag transaction</strong><small>Explain it in a footnote on the report</small></span><span aria-hidden="true">›</span>
            </button>` : ""}
            <button class="transaction-actions__option transaction-actions__option--void" type="button" id="action-void">
              <span><strong>Void transaction</strong><small>Mark an entry as recorded by mistake</small></span><span aria-hidden="true">›</span>
            </button>
          </div>
        </dialog>
        ${this.collectionsEnabled ? `
        <dialog class="edit-modal" id="collection-modal" aria-labelledby="collection-modal-title">
          <div class="edit-modal__header"><h2 id="collection-modal-title">Add collection</h2><button class="edit-modal__close" type="button" aria-label="Close collection dialog">×</button></div>
          <form class="account-form" id="collection-form"${this.collectionMembersEnabled ? " novalidate" : ""}>
            ${this.collectionMembersEnabled ? `<div class="transaction-form__progress" id="collection-progress" role="progressbar"
              aria-label="Collection progress" aria-valuemin="0" aria-valuemax="2" aria-valuenow="0" aria-valuetext="Step 1 of 2">
              <span class="transaction-form__progress-pill" aria-hidden="true"></span>
              <span class="transaction-form__progress-pill" aria-hidden="true"></span>
            </div>` : ""}
            <div class="transaction-form__step" id="collection-details">
            <div class="account-form__field"><label for="collection-title">Title</label><input id="collection-title" maxlength="200" required /></div>
            <div class="account-form__field">
              <label for="collection-target">Goal${this.collectionGoalsOptional ? ' <span class="form-optional">optional</span>' : ""}</label>
              <div class="amount-input">
                <span aria-hidden="true">₱</span>
                <input id="collection-target" type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="Goal in PHP"${this.collectionGoalsOptional || this.collectionMembersEnabled ? "" : " required"} />
              </div>
              ${this.collectionMembersEnabled ? `<span class="account-form__hint" id="collection-target-hint">Adding people${this.collectionOpenAmountsEnabled ? " with amounts" : ""} in the next step sets the goal to their total.</span>` : ""}
            </div>
            </div>
            ${this.collectionMembersEnabled ? `<div class="transaction-form__step" id="collection-people" hidden>
              <h3 id="collection-people-heading" tabindex="-1">People <span class="form-optional">optional</span></h3>
              <div class="account-form__field">
                <label for="collection-names">Names, one per line</label>
                <textarea id="collection-names" rows="4" placeholder="Juan Dela Cruz&#10;Maria Santos"></textarea>
              </div>
              <div class="account-form__field">
                <label for="collection-each">Amount for each${this.collectionOpenAmountsEnabled ? ' <span class="form-optional">optional</span>' : ""}</label>
                <div class="amount-input">
                  <span aria-hidden="true">₱</span>
                  <input id="collection-each" type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="Amount for each person in PHP" />
                </div>
              </div>
              ${this.collectionOpenAmountsEnabled ? '<span class="account-form__hint">Leave the amount empty to just record what each person pays. You can also add names while recording payments.</span>' : ""}
              <button type="button" class="filter-chip collection-people__button" id="collection-add-people">Add people</button>
              <p class="account-form__hint" id="collection-people-total" aria-live="polite"></p>
              <div class="collection-people__rows" id="collection-rows"></div>
              <button type="button" class="filter-chip collection-people__button" id="collection-sponsors" aria-pressed="false">+ Allow sponsors</button>
              <span class="account-form__hint">Sponsor money counts toward the goal without marking anyone as paid.</span>
            </div>` : ""}
            <div class="account-form__field" id="collection-reason-field" hidden><label for="collection-reason">Reason for edit</label><input id="collection-reason" maxlength="500" /></div>
            ${this.collectionMembersEnabled ? `<div class="transaction-form__actions">
              <button class="button transaction-form__back" id="collection-back" type="button" hidden>Back</button>
              <button class="button button--primary" id="collection-submit" type="submit">Next</button>
            </div>` : '<button class="button button--primary" type="submit">Save collection</button>'}
          </form>
        </dialog>
        <dialog class="edit-modal" id="collection-link-modal" aria-labelledby="collection-link-title">
          <div class="edit-modal__header"><h2 id="collection-link-title">Change collection</h2><button class="edit-modal__close" type="button" aria-label="Close collection dialog">×</button></div>
          <form class="account-form" id="collection-link-form">
            <div class="account-form__field">
              <label id="collection-link-select-label" for="collection-link-select">Collection</label>
              ${renderTransactionPicker("collection-link-select", "None", [{ value: "", label: "None" }, ...this.collections.map((c) => ({ value: c.id, label: c.title }))], false)}
            </div>
            ${this.collectionMembersEnabled ? `<div class="account-form__field" id="collection-link-member-field" hidden>
              <label id="collection-link-member-label" for="collection-link-member">Person</label>
              ${renderSearchPicker("collection-link-member", "Search a name")}
              <span class="account-form__hint" hidden>For money given back to someone who paid too much.</span>
            </div>` : ""}
            <div class="account-form__field"><label for="collection-link-reason">Reason for change</label><input id="collection-link-reason" maxlength="500" required /></div>
            <button class="button button--primary" type="submit">Save link</button>
          </form>
        </dialog>` : ""}
        ${this.collectionLifecycleEnabled ? `<dialog class="edit-modal" id="collection-lifecycle-modal" aria-labelledby="collection-lifecycle-title">
          <div class="edit-modal__header"><h2 id="collection-lifecycle-title"></h2><button class="edit-modal__close" type="button" aria-label="Close collection action">×</button></div>
          <form class="account-form" id="collection-lifecycle-form">
            <p class="account-form__hint" id="collection-lifecycle-description"></p>
            <div class="account-form__field"><label for="collection-lifecycle-reason">Reason</label><input id="collection-lifecycle-reason" maxlength="500" required /></div>
            <button class="button button--primary" type="submit" id="collection-lifecycle-submit"></button>
          </form>
        </dialog>` : ""}
        <dialog class="edit-modal receipt-modal" id="receipt-modal" aria-labelledby="receipt-modal-title">
          <div class="edit-modal__header"><h2 id="receipt-modal-title">Receipt</h2><button class="edit-modal__close" type="button" aria-label="Close receipt preview">×</button></div>
          <div class="receipt-preview">
            <div class="receipt-preview__stage"><img id="receipt-preview-image" alt="" /><span class="receipt-preview__loading" role="status">Loading receipt…</span></div>
            <div class="receipt-preview__nav">
              <button class="filter-chip" type="button" id="receipt-preview-previous">‹ Previous</button>
              <span id="receipt-preview-position" aria-live="polite"></span>
              <button class="filter-chip" type="button" id="receipt-preview-next">Next ›</button>
            </div>
            <dl class="transaction-summary receipt-preview__details" id="receipt-preview-details"></dl>
            <div class="receipt-preview__actions">
              <button class="button receipt-preview__rotate" type="button" id="receipt-preview-rotate">↻ Rotate</button>
              <a class="button button--primary receipt-preview__download" id="receipt-preview-download">Download</a>
            </div>
          </div>
        </dialog>
        ${renderPastModal()}
        ${renderPastBar(this.pastDate)}
        ${renderRecordsModal()}
        ${renderPasswordModal()}
        <dialog class="edit-modal" id="void-modal" aria-labelledby="void-modal-title">
          <div class="edit-modal__header">
            <h2 id="void-modal-title">Void transaction</h2>
            <button class="edit-modal__close" type="button" aria-label="Close void dialog">×</button>
          </div>
          <form class="account-form" id="void-form">
            <div class="account-form__field">
              <label for="void-amount">Current total</label>
              <div class="amount-input">
                <span aria-hidden="true">₱</span>
                <input id="void-amount" type="number" aria-label="Current total in PHP" readonly />
              </div>
              <span class="account-form__hint">Voiding removes the transaction's effect on balances while preserving its history.</span>
            </div>
            <div class="account-form__field">
              <label for="void-reason">Reason</label>
              <input id="void-reason" type="text" maxlength="500" placeholder="e.g. Entered by mistake" required />
            </div>
            <p class="account-form__hint">${this.voidEnabled ? "This cannot be undone. Genuine refunds should be recorded separately." : "Voiding is unavailable until the database is updated."}</p>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit" ${this.voidEnabled ? "" : "disabled"}>Void transaction</button>
          </form>
        </dialog>
        <dialog class="edit-modal" id="flag-modal" aria-labelledby="flag-modal-title">
          <div class="edit-modal__header">
            <h2 id="flag-modal-title">Flag transaction</h2>
            <button class="edit-modal__close" type="button" aria-label="Close flag dialog">×</button>
          </div>
          <form class="account-form" id="flag-form">
            <div class="account-form__field">
              <label for="flag-note">Explanation</label>
              <textarea id="flag-note" rows="3" maxlength="200" placeholder="e.g. Receipt to follow" required></textarea>
              <span class="account-form__hint">The printed report marks this transaction with an asterisk and shows this under the table. Officers can see it; the public page cannot.</span>
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <div class="receipt-preview__actions">
              <button class="button receipt-preview__rotate" type="button" id="flag-remove">Remove flag</button>
              <button class="button button--primary" type="submit">Save flag</button>
            </div>
          </form>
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
              <div class="account-form__wallets" id="account-wallets">
                <div class="account-form__wallet" data-wallet-type="Cash">
                  <label for="account-cash">Cash <span>PHP</span></label>
                  <div class="amount-input">
                    <span aria-hidden="true">₱</span>
                    <input id="account-cash" type="number" inputmode="decimal" min="0" step="0.01" value="0" required />
                  </div>
                </div>
              </div>
              <button class="account-form__add-wallet" id="account-add-wallet" type="button" aria-expanded="false" aria-controls="account-wallet-picker" ${walletTypes.length === 1 ? "disabled" : ""}>+ <span>Add wallet</span></button>
              <div class="account-position" id="account-wallet-picker" hidden>
                <label for="account-wallet-search">Search wallets</label>
                <input id="account-wallet-search" type="text" role="combobox" aria-autocomplete="list" aria-controls="account-wallet-options" aria-expanded="false" autocomplete="off" placeholder="Search wallets" />
                <div class="account-position__list" id="account-wallet-options" role="listbox" aria-label="Available wallets" hidden>
                  ${walletTypes.filter((type) => type !== "Cash").map((type, index) => `<div class="account-position__option" id="account-wallet-option-${index}" role="option" aria-selected="false" data-type="${escapeHtml(type)}">${escapeHtml(type)}</div>`).join("")}
                </div>
                <p class="account-form__hint" id="account-wallet-empty" role="status" hidden>No matching wallets.</p>
              </div>
            </fieldset>
            <div class="account-form__field">
              <label for="account-opening-date">Opening balance date</label>
              <input id="account-opening-date" type="date" min="${EARLIEST_LEDGER_DATE}" max="${todayKey}" required />
              <span class="account-form__hint">Applies to all initial amounts above.</span>
            </div>
            <p class="account-form__hint">${this.catalog.positions.length === 0 ? "No active officer positions are configured." : availablePositions.length === 0 ? "All positions have non-zero balances." : ""}</p>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit" ${availablePositions.length === 0 ? "disabled" : ""}>Create account</button>
          </form>
        </dialog>
        <dialog class="edit-modal" id="manage-wallet-modal" aria-labelledby="manage-wallet-title">
          <div class="edit-modal__header">
            <h2 id="manage-wallet-title">Manage wallets</h2>
            <button class="edit-modal__close" type="button" aria-label="Close manage wallets dialog">×</button>
          </div>
          <form class="account-form" id="manage-wallet-form">
            <div class="manage-wallet__current">
              <span class="account-form__hint">Current wallets</span>
              <div class="manage-wallet__pills" id="manage-wallet-current"></div>
            </div>
            <div class="account-form__field">
              <label for="manage-wallet-search">Add wallet</label>
              <div class="account-position" id="manage-wallet-picker">
                <input id="manage-wallet-search" type="text" role="combobox" aria-autocomplete="list" aria-controls="manage-wallet-options" aria-expanded="false" autocomplete="off" placeholder="Search wallets" required />
                <div class="account-position__list" id="manage-wallet-options" role="listbox" aria-label="Available wallets" hidden>
                  ${walletTypes.map((type, index) => `<div class="account-position__option" id="manage-wallet-option-${index}" role="option" aria-selected="false" data-type="${escapeHtml(type)}">${escapeHtml(type)}</div>`).join("")}
                </div>
              </div>
              <span class="account-form__hint" id="manage-wallet-hint">Choose a wallet not already on this account.</span>
            </div>
            <div class="account-form__field">
              <label for="manage-wallet-balance">Initial amount</label>
              <div class="amount-input">
                <span aria-hidden="true">₱</span>
                <input id="manage-wallet-balance" type="number" inputmode="decimal" min="0" step="0.01" value="0" aria-label="Initial amount in PHP" required />
              </div>
            </div>
            <div class="account-form__field">
              <label for="manage-wallet-opening-date">Opening balance date</label>
              <input id="manage-wallet-opening-date" type="date" min="${EARLIEST_LEDGER_DATE}" max="${todayKey}" required />
              <span class="account-form__hint">An initial transaction is recorded only for a nonzero amount.</span>
            </div>
            <p class="account-form__error" role="alert" hidden></p>
            <button class="button button--primary" type="submit" id="manage-wallet-submit">Add wallet</button>
          </form>
        </dialog>
        <dialog class="edit-modal" id="transaction-modal" aria-labelledby="transaction-modal-title">
          <div class="edit-modal__header">
            <h2 id="transaction-modal-title">Add transaction</h2>
            <button class="edit-modal__close" type="button" aria-label="Close add transaction dialog">×</button>
          </div>
          <form class="account-form" id="transaction-form" novalidate>
            <div class="transaction-form__progress" id="transaction-progress" role="progressbar"
              aria-label="Transaction progress" aria-valuemin="0" aria-valuemax="3" aria-valuenow="0"
              aria-valuetext="Step 1 of 3" aria-live="polite">
              <span class="transaction-form__progress-pill" aria-hidden="true"></span>
              <span class="transaction-form__progress-pill" aria-hidden="true"></span>
              <span class="transaction-form__progress-pill" aria-hidden="true"></span>
            </div>
            <div class="transaction-form__step" id="transaction-details">
              <h3 id="transaction-details-heading" tabindex="-1">Transaction details</h3>
              <div class="account-form__field">
                <label for="transaction-title">Title</label>
                <input id="transaction-title" type="text" maxlength="200" placeholder="e.g. Membership dues" required />
              </div>
              <div class="account-form__field">
                <label for="transaction-amount">Amount</label>
                <div class="amount-input">
                  <span aria-hidden="true">₱</span>
                  <input id="transaction-amount" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00" aria-label="Amount in PHP" required />
                </div>
                <div class="amount-fill" id="transaction-amount-fill" role="group" aria-label="Move a wallet's full balance" hidden>
                  <span class="account-form__hint">Move everything from a wallet:</span>
                  ${expenseTransactionWallets(this.wallets, Number.NaN).map((wallet) => `<button type="button" class="filter-chip amount-fill__button" data-wallet-id="${escapeHtml(wallet.id)}" data-balance="${wallet.balance}" aria-pressed="false">${escapeHtml(wallet.name)} <span class="money-figure">₱${formatAmount(wallet.balance)}</span></button>`).join("")}
                </div>
              </div>
              <div class="account-form__field">
                <label for="transaction-date">Date</label>
                <input id="transaction-date" type="date" min="${EARLIEST_LEDGER_DATE}" max="${todayKey}" required />
              </div>
              <div class="account-form__field" id="transaction-category-field">
                <label for="transaction-category">Category${this.categoryEditsEnabled ? ' <span class="form-optional">optional</span>' : ""}</label>
                <div class="account-position" id="transaction-category-picker">
                  <input id="transaction-category" type="text" maxlength="100" role="combobox" aria-autocomplete="list"
                    aria-controls="transaction-categories" aria-expanded="false" autocomplete="off" placeholder="Search or add a category" />
                  <div class="account-position__list" id="transaction-categories" role="listbox" aria-label="Categories" hidden>
                    ${transactionCategories(this.transactions).map((category, index) => `<div class="account-position__option" id="transaction-category-option-${index}" role="option" aria-selected="false">${escapeHtml(category)}</div>`).join("")}
                  </div>
                </div>
                <span class="account-form__hint">Search an existing category or enter a new one.</span>
              </div>
              ${this.collectionsEnabled ? `<div class="account-form__field" id="transaction-collection-field" hidden>
                <label id="transaction-collection-label" for="transaction-collection">Collection <span class="form-optional">optional</span></label>
                ${renderTransactionPicker("transaction-collection", "None", [{ value: "", label: "None" }, ...this.collections.filter((c) => !c.archived).map((c) => ({ value: c.id, label: c.title }))], false)}
              </div>` : ""}
              ${this.collectionMembersEnabled ? `<div class="account-form__field" id="transaction-member-field" hidden>
                <label id="transaction-member-label" for="transaction-member">Person</label>
                ${renderSearchPicker("transaction-member", "Search a name")}
                <span class="account-form__hint" hidden>For money given back to someone who paid too much.</span>
              </div>` : ""}
            </div>
            <div class="transaction-form__step" id="transaction-wallets" hidden>
              <h3 id="transaction-wallets-heading" tabindex="-1">Choose wallets</h3>
              <label id="transaction-wallet-label" for="transaction-wallet">Account wallet</label>
              ${renderTransactionPicker("transaction-wallet", "Select a wallet", transactionWallets(this.wallets).map((wallet) => ({ value: wallet.id, label: wallet.name })))}
              <span class="account-form__hint" id="transaction-wallet-hint" hidden>Only wallets with enough funds are shown.</span>
              <div class="account-form__field" id="transaction-destination-field" hidden>
                <label id="transaction-destination-label" for="transaction-destination">To wallet</label>
                ${renderTransactionPicker("transaction-destination", "Select a wallet", transactionWallets(this.wallets).map((wallet) => ({ value: wallet.id, label: wallet.name })))}
              </div>
            </div>
            <div class="transaction-form__step" id="transaction-receipt" hidden>
              <h3 id="transaction-receipt-heading" tabindex="-1">Add receipt</h3>
              <dl class="transaction-summary" id="transaction-summary" aria-label="Check before saving" hidden></dl>
              <div class="account-form__field" id="transaction-receipt-field">
                <span class="receipt-file-label">Receipt file</span>
                <input id="transaction-receipt-file" class="receipt-file-input" type="file"
                  accept="image/jpeg,image/png,image/webp" aria-label="Transaction receipt file" aria-describedby="transaction-receipt-hint" />
                <label class="receipt-dropzone" id="transaction-receipt-dropzone" for="transaction-receipt-file">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 16V4m-4 4 4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
                  </svg>
                  <span>Drag and drop a receipt, or <strong>browse files</strong></span>
                  <small id="transaction-receipt-name" aria-live="polite">No file selected</small>
                </label>
                <input id="transaction-receipt-camera" class="receipt-file-input" type="file" accept="image/*" capture="environment" tabindex="-1" aria-hidden="true" />
                <label class="button receipt-camera" for="transaction-receipt-camera">Take a photo</label>
                <span class="account-form__hint" id="transaction-receipt-hint">JPEG, PNG or WebP, up to 10 MB. A receipt is required.</span>
              </div>
              <p class="account-form__error" id="transaction-receipt-error" role="alert" hidden></p>
              ${this.notesEnabled ? `<div class="account-form__field">
                <label for="transaction-note">Note <span class="form-optional">optional</span></label>
                <textarea id="transaction-note" rows="3" maxlength="500" placeholder="e.g. Paid in two parts"></textarea>
              </div>` : ""}
            </div>
            <div class="transaction-form__actions">
              <button class="button transaction-form__back" id="transaction-back" type="button" hidden>Back</button>
              <button class="button button--primary" id="transaction-submit" type="submit">Next</button>
              <div class="receipt-upload-progress" id="transaction-receipt-progress" role="progressbar" aria-label="Receipt upload"
                aria-valuemin="0" aria-valuemax="100" tabindex="-1" hidden><span class="receipt-upload-progress__text"><span class="receipt-upload-progress__label" aria-live="polite">Saving transaction…</span><small class="receipt-upload-progress__hint">Keep this window open until it finishes.</small></span></div>
            </div>
          </form>
        </dialog>
      </div>
    `;

    animateDisclosures(this.root.querySelector<HTMLElement>(".dashboard")!);

    const memberName = (transaction: Transaction): string =>
      this.collections.find((collection) => collection.id === transaction.collectionId)
        ?.members?.find((member) => member.id === transaction.collectionMemberId)?.name ?? "";

    const renderMonth = (dates: string[]): void => {
      const list = this.root.querySelector<HTMLElement>("#tx-list")!;
      list.innerHTML = dates.map((date) => {
        const txs = transactionsByDate[date] ?? [];
        const title = `<span class="tx-date-heading">${date === todayKey && !this.pastDate ? '<span class="tx-date-today">Today</span>' : ""}<span class="tx-date-title">${formatDateLabel(date)}</span></span>`;
        if (txs.length === 0) {
          if (!this.canWrite || date < EARLIEST_LEDGER_DATE) {
            return `<div class="tx-date-section" data-date="${date}"><div class="tx-date-header">${title}<span class="tx-date-line"></span></div></div>`;
          }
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
                  ${groupByCollection(txs.slice().reverse()).map((run) => {
                    const grouped = isGroupRun(run);
                    const cards = run.transactions.map(
                    (t) => `
                    <div class="tx-item-shell${t.void ? " tx-item-shell--voided" : ""}${t.flag && !t.void ? " tx-item-shell--flagged" : ""}">
                      ${this.canWrite && !t.void ? `
                      <span class="tx-item__hover-zone" aria-hidden="true"></span>
                      <div class="tx-item__swipe-actions">
                        <button class="tx-item__swipe-action" type="button" data-action="edit" aria-label="Edit ${escapeHtml(t.description)}">Edit</button>
                      </div>` : ""}
                      <div class="tx-item" role="group" aria-label="${escapeHtml(t.description)}${t.void ? ". Voided" : this.canWrite ? ". Drag left for transaction actions" : ""}" data-transaction-id="${escapeHtml(t.id)}" data-type="${t.type}" data-positions="${[[t.walletId, t.wallet], [t.fromWalletId, t.fromWallet], [t.toWalletId, t.toWallet]]
                        .filter(([id, name]) => id || name)
                        .map(([id, name]) => this.wallets.find((w) => id ? w.id === id : w.name === name)?.position ?? "")
                        .filter(Boolean)
                        .filter((position, index, all) => all.indexOf(position) === index)
                        .map(escapeHtml)
                        .join("|")}">
                        ${this.canWrite && !t.void ? `<span class="tx-item__drag-hint" aria-hidden="true">
                          <svg viewBox="0 0 16 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 4v16M11 4v16"/></svg>
                        </span>` : ""}
                        ${t.void ? `<div class="tx-item__banners">
                          ${t.void ? '<strong class="tx-item__void-label">Voided</strong>' : ""}
                        </div>` : ""}
                        <div class="tx-item__top">
                          <div class="tx-item__main">
                            ${t.category && t.category.toLocaleLowerCase() !== "initial balance" ? `<span class="tx-item__category">${escapeHtml(t.category)}</span>` : ""}
                            <p class="tx-item__desc">${escapeHtml(t.description)}</p>
                            ${grouped && memberName(t) ? `<span class="tx-item__member">${MEMBER_ICON}${escapeHtml(memberName(t))}</span>` : ""}
                            <div class="tx-item__meta">
                              <button type="button" class="tx-item__copy-id" aria-label="Copy transaction ID${t.createdByPosition ? `. Recorded by ${escapeHtml(t.createdByPosition)}` : ""}">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>
                                <span class="tx-item__copy-id-text" aria-hidden="true">
                                  ${t.createdByPosition ? `<span class="tx-item__recorded-by">Recorded by ${escapeHtml(t.createdByPosition)}</span>` : ""}
                                  <span class="tx-item__copy-id-label">Copy transaction ID</span>
                                </span>
                              </button>
                            </div>
                            ${t.note ? `<p class="tx-item__note">${escapeHtml(t.note)}</p>` : ""}
                            ${t.flag ? `<p class="tx-item__flag"><strong>Flagged</strong> ${escapeHtml(t.flag)}</p>` : ""}
                            ${this.receiptsEnabled && t.hasReceipt ? `
                              <div class="tx-item__actions">
                                <button type="button" class="tx-receipt-button" data-receipt-action="view" data-transaction-id="${escapeHtml(t.id)}">${RECEIPT_LINK_ICON}<span>View receipt</span></button>
                              </div>
                            ` : ""}
                          </div>
                          <div class="tx-item__details">
                            <p class="tx-item__amount ${t.type}">${formatTransactionAmount(t.type, t.amount)}</p>
                            <p class="tx-item__wallet">${t.type === "transfer"
                              ? `from ${escapeHtml(t.fromWallet ?? "")} to ${escapeHtml(t.toWallet ?? "")}`
                              : `${t.type === "income" ? "to" : "from"} ${escapeHtml(t.wallet ?? "")}`}</p>
                          </div>
                        </div>
                        ${renderTransactionVoid(t)}
                        <div class="tx-item__history">
                          ${renderTransactionHistory(t)}
                        </div>
                      </div>
                    </div>
                  `
                  ).join("");
                    if (!grouped) return cards;
                    const collectionTitle = this.collections.find((entry) => entry.id === run.collectionId)?.title ?? "";
                    const summary = groupSummary(run.transactions);
                    return `
                    <div class="tx-group" role="group" aria-label="${escapeHtml(collectionTitle)} collection">
                      <div class="tx-group__header">
                        <span class="tx-group__title">In ${escapeHtml(collectionTitle)} collection</span>
                        <span class="tx-group__summary"><span class="tx-group__count">${groupCountLabel(summary.count, summary.hasExpense)}</span><span class="tx-group__total">${summary.total < 0 ? "−" : ""}₱${formatAmount(Math.abs(summary.total))}</span></span>
                      </div>
                      <div class="tx-group__body">${cards}</div>
                    </div>`;
                  }).join("")}
                  ${this.canWrite && date >= EARLIEST_LEDGER_DATE ? `
                    <button class="tx-date-add tx-date-add-card" type="button" aria-label="Add transaction for ${formatDateLabel(date)}">
                      <span class="tx-date-add-card__plus" aria-hidden="true">+</span>
                    </button>` : ""}
                </div>
              </details>
            `;
      }).join("");
    };

    const totalControls = this.root.querySelectorAll<HTMLButtonElement>("[data-total-slide]");
    const totalSlides = this.root.querySelector<HTMLElement>(".grand-total__slides");
    const totalContent = this.root.querySelector<HTMLElement>(".grand-total-card__content--slides");
    totalControls.forEach((button) => button.addEventListener("click", () => {
      const nextSlide = button.dataset.totalSlide === "projected" ? "projected" : "current";
      if (nextSlide === this.totalSlide) return;
      this.totalSlide = nextSlide;
      if (totalSlides) totalSlides.dataset.activeSlide = nextSlide;
      if (totalContent) totalContent.dataset.slideTransition = nextSlide;
      totalControls.forEach((control) => control.setAttribute("aria-pressed", String(control.dataset.totalSlide === this.totalSlide)));
      this.root.querySelectorAll<HTMLElement>("[data-total-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.totalPanel !== this.totalSlide;
      });
    }));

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
    const accountOpeningDate = this.root.querySelector<HTMLInputElement>("#account-opening-date")!;
    const accountPosition = this.root.querySelector<HTMLButtonElement>("#account-position")!;
    const positionPicker = this.root.querySelector<HTMLElement>("#account-position-picker")!;
    const positionValue = this.root.querySelector<HTMLElement>("#account-position-value")!;
    const positionList = this.root.querySelector<HTMLElement>("#account-position-list")!;
    const positionOptions = [...positionList.querySelectorAll<HTMLElement>("[role=option]")];
    const positionPopup = createPickerPopup(positionList, accountPosition);
    const accountCash = this.root.querySelector<HTMLInputElement>("#account-cash")!;
    const accountWallets = this.root.querySelector<HTMLElement>("#account-wallets")!;
    const addWallet = this.root.querySelector<HTMLButtonElement>("#account-add-wallet")!;
    const walletPicker = this.root.querySelector<HTMLElement>("#account-wallet-picker")!;
    const walletSearch = this.root.querySelector<HTMLInputElement>("#account-wallet-search")!;
    const walletList = this.root.querySelector<HTMLElement>("#account-wallet-options")!;
    const walletEmpty = this.root.querySelector<HTMLElement>("#account-wallet-empty")!;
    const walletOptions = [...walletList.querySelectorAll<HTMLElement>("[role=option]")];
    const walletPopup = createPickerPopup(walletList, walletSearch);
    let activeWallet = -1;
    const closeWalletPicker = (): void => {
      walletPicker.hidden = true;
      walletPopup.close();
      addWallet.setAttribute("aria-expanded", "false");
      walletSearch.setAttribute("aria-expanded", "false");
      walletSearch.removeAttribute("aria-activedescendant");
      activeWallet = -1;
    };
    const filterWallets = (): void => {
      const selected = new Set([...accountWallets.querySelectorAll<HTMLElement>("[data-wallet-type]")].map((row) => row.dataset.walletType));
      const term = walletSearch.value.trim().toLocaleLowerCase();
      walletOptions.forEach((option) => {
        option.hidden = selected.has(option.dataset.type) || !(option.textContent ?? "").toLocaleLowerCase().includes(term);
        option.classList.remove("is-active");
      });
      activeWallet = -1;
      walletSearch.removeAttribute("aria-activedescendant");
      if (walletOptions.some((option) => !option.hidden)) walletPopup.open();
      else walletPopup.close();
      walletEmpty.hidden = !walletList.hidden;
      walletSearch.setAttribute("aria-expanded", String(!walletList.hidden));
    };
    const selectWallet = (option: HTMLElement): void => {
      const type = walletTypes.find((item) => item === option.dataset.type);
      if (!type || type === "Cash") return;
      const row = document.createElement("div");
      row.className = "account-form__wallet";
      row.dataset.walletType = type;
      const id = `account-wallet-${walletTypes.indexOf(type)}`;
      row.innerHTML = `<label for="${id}">${escapeHtml(type)} <span>PHP</span></label>
        <div class="amount-input">
          <span aria-hidden="true">₱</span>
          <input id="${id}" type="number" inputmode="decimal" min="0" step="0.01" value="0" required />
        </div>
        <button class="account-form__remove-wallet" type="button" aria-label="Remove ${escapeHtml(type)} wallet">×</button>`;
      row.querySelector("button")!.addEventListener("click", () => {
        row.remove();
        addWallet.disabled = walletTypes.length === 1;
        addWallet.focus();
      });
      accountWallets.append(row);
      addWallet.disabled = accountWallets.children.length === walletTypes.length;
      closeWalletPicker();
      row.querySelector<HTMLInputElement>("input")!.focus();
    };
    addWallet.addEventListener("click", () => {
      if (!walletPicker.hidden) {
        closeWalletPicker();
        return;
      }
      walletPicker.hidden = false;
      addWallet.setAttribute("aria-expanded", "true");
      walletSearch.value = "";
      filterWallets();
      walletSearch.focus();
    });
    walletSearch.addEventListener("input", filterWallets);
    walletSearch.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeWalletPicker();
        addWallet.focus();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const visible = walletOptions.filter((option) => !option.hidden);
        if (!visible.length) return;
        activeWallet = activeWallet < 0 ? (event.key === "ArrowDown" ? 0 : visible.length - 1)
          : Math.max(0, Math.min(visible.length - 1, activeWallet + (event.key === "ArrowDown" ? 1 : -1)));
        walletOptions.forEach((option) => option.classList.toggle("is-active", option === visible[activeWallet]));
        walletSearch.setAttribute("aria-activedescendant", visible[activeWallet].id);
        visible[activeWallet].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter") {
        event.preventDefault();
        const visible = walletOptions.filter((option) => !option.hidden);
        if (activeWallet >= 0) selectWallet(visible[activeWallet]);
      }
    });
    walletList.addEventListener("pointerdown", (event) => event.preventDefault());
    walletList.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const option = event.target.closest<HTMLElement>("[role=option]");
      if (option && !option.hidden) selectWallet(option);
    });
    walletSearch.addEventListener("blur", (event) => {
      if (event.relatedTarget !== addWallet) closeWalletPicker();
    });
    accountModal.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Node && !walletPicker.contains(event.target) && !addWallet.contains(event.target)) closeWalletPicker();
    });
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
      if (open) positionPopup.open();
      else positionPopup.close();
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
      if (event.target === accountModal && !this.saving) accountModal.close();
    });
    accountModal.addEventListener("close", () => {
      closeWalletPicker();
      positionPopup.close();
      accountModal.querySelector(".toast-region")?.remove();
    });
    accountForm.addEventListener("input", () => {
      accountError.hidden = true;
      accountModal.querySelectorAll<HTMLElement>(".toast--error")
        .forEach((toast) => toast.dispatchEvent(new Event("toast:dismiss")));
    });
    accountForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const amounts = [...accountWallets.querySelectorAll<HTMLElement>("[data-wallet-type]")].flatMap((row) => {
        const type = row.dataset.walletType;
        const input = row.querySelector<HTMLInputElement>("input");
        return type && input ? [{ type, balance: input.valueAsNumber }] : [];
      });
      const result = createAccount(this.wallets, selectedPosition, amounts, this.catalog);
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
      if (!await this.save("create_account", { position: selectedPosition, date: accountOpeningDate.value, amounts }, accountForm, accountModal)) return;
      accountModal.close();
      this.render();
      showToast("Account created.", "info");
    });
    const manageModal = this.root.querySelector<HTMLDialogElement>("#manage-wallet-modal")!;
    const manageForm = this.root.querySelector<HTMLFormElement>("#manage-wallet-form")!;
    const manageTitle = this.root.querySelector<HTMLElement>("#manage-wallet-title")!;
    const manageCurrent = this.root.querySelector<HTMLElement>("#manage-wallet-current")!;
    const manageSearch = this.root.querySelector<HTMLInputElement>("#manage-wallet-search")!;
    const manageList = this.root.querySelector<HTMLElement>("#manage-wallet-options")!;
    const manageOptions = [...manageList.querySelectorAll<HTMLElement>("[role=option]")];
    const manageBalance = this.root.querySelector<HTMLInputElement>("#manage-wallet-balance")!;
    const manageOpeningDate = this.root.querySelector<HTMLInputElement>("#manage-wallet-opening-date")!;
    const manageSubmit = this.root.querySelector<HTMLButtonElement>("#manage-wallet-submit")!;
    const manageHint = this.root.querySelector<HTMLElement>("#manage-wallet-hint")!;
    const manageError = manageForm.querySelector<HTMLElement>(".account-form__error")!;
    const managePopup = createPickerPopup(manageList, manageSearch);
    const accountMenus = [...this.root.querySelectorAll<HTMLElement>(".account-card-wrap, .collection-card")].flatMap((wrapper) => {
      const toggle = wrapper.querySelector<HTMLButtonElement>(".account-card__menu-toggle");
      const menu = wrapper.querySelector<HTMLElement>(".account-card__menu");
      if (!toggle || !menu) return [];
      const popup = createPickerPopup(menu, toggle, { minWidth: 176, align: "end" });
      return [{ wrapper, toggle, menu, popup }];
    });
    const closeAccountMenus = (): void => {
      accountMenus.forEach(({ toggle, popup }) => {
        popup.close();
        toggle.setAttribute("aria-expanded", "false");
      });
    };
    accountMenus.forEach(({ wrapper, toggle, menu, popup }) => {
      toggle.addEventListener("click", () => {
        const opening = menu.hidden;
        closeAccountMenus();
        if (opening) {
          popup.open();
          toggle.setAttribute("aria-expanded", "true");
          menu.querySelector<HTMLButtonElement>("[role=menuitem]")!.focus();
        }
      });
      wrapper.addEventListener("focusout", (event) => {
        if (!(event.relatedTarget instanceof Node) || !wrapper.contains(event.relatedTarget)) closeAccountMenus();
      });
      wrapper.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !menu.hidden) {
          event.preventDefault();
          event.stopPropagation();
          closeAccountMenus();
          toggle.focus();
        }
      });
    });
    const closeAccountMenuOnOutsideClick = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && !accountMenus.some(({ wrapper }) => wrapper.contains(target))) closeAccountMenus();
    };
    document.addEventListener("pointerdown", closeAccountMenuOnOutsideClick);
    let managedPosition = "";
    let activeManageOption = -1;
    const closeManageOptions = (): void => {
      managePopup.close();
      manageSearch.setAttribute("aria-expanded", "false");
      manageSearch.removeAttribute("aria-activedescendant");
      activeManageOption = -1;
    };
    const filterManageOptions = (): void => {
      const activeTypes = new Set(this.wallets.filter((wallet) => wallet.position === managedPosition && !wallet.inactive).map((wallet) => wallet.type));
      const term = manageSearch.value.trim().toLocaleLowerCase();
      manageOptions.forEach((option) => {
        const type = walletTypes.find((entry) => entry === option.dataset.type);
        option.hidden = !type || activeTypes.has(type) || !type.toLocaleLowerCase().includes(term);
        option.classList.remove("is-active");
      });
      activeManageOption = -1;
      manageSearch.removeAttribute("aria-activedescendant");
      if (manageOptions.some((option) => !option.hidden)) managePopup.open();
      else managePopup.close();
      manageSearch.setAttribute("aria-expanded", String(!manageList.hidden));
    };
    const chooseManageOption = (option: HTMLElement): void => {
      manageSearch.value = option.dataset.type ?? "";
      manageSearch.setCustomValidity("");
      closeManageOptions();
      manageBalance.focus();
    };
    this.root.querySelectorAll<HTMLButtonElement>(".account-card-wrap .account-card__manage").forEach((button) => {
      button.addEventListener("click", () => {
        managedPosition = button.dataset.position ?? "";
        closeAccountMenus();
        button.closest<HTMLElement>(".account-card-wrap")!.querySelector<HTMLButtonElement>(".account-card__menu-toggle")!.focus();
        const active = this.wallets.filter((wallet) => wallet.position === managedPosition && !wallet.inactive);
        manageForm.reset();
        manageOpeningDate.value = todayKey;
        manageSearch.setCustomValidity("");
        manageError.hidden = true;
        const full = walletTypes.every((type) => active.some((wallet) => wallet.type === type));
        manageTitle.textContent = `Manage ${managedPosition} wallets`;
        manageCurrent.replaceChildren(...active.map((wallet) => {
          const pill = document.createElement("span");
          pill.className = "manage-wallet__pill";
          pill.textContent = wallet.type;
          return pill;
        }));
        manageHint.textContent = full ? "All available wallets have been added." : "Choose a wallet not already on this account.";
        manageSearch.disabled = full;
        manageBalance.disabled = full;
        manageSubmit.disabled = full;
        manageModal.showModal();
      });
    });
    manageSearch.addEventListener("focus", filterManageOptions);
    manageSearch.addEventListener("input", () => {
      manageSearch.setCustomValidity("");
      manageError.hidden = true;
      filterManageOptions();
    });
    manageSearch.addEventListener("blur", closeManageOptions);
    manageSearch.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !manageList.hidden) {
        event.preventDefault();
        event.stopPropagation();
        closeManageOptions();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (manageList.hidden) filterManageOptions();
        const visible = manageOptions.filter((option) => !option.hidden);
        if (!visible.length) return;
        activeManageOption = activeManageOption < 0 ? (event.key === "ArrowDown" ? 0 : visible.length - 1)
          : Math.max(0, Math.min(visible.length - 1, activeManageOption + (event.key === "ArrowDown" ? 1 : -1)));
        manageOptions.forEach((option) => option.classList.toggle("is-active", option === visible[activeManageOption]));
        manageSearch.setAttribute("aria-activedescendant", visible[activeManageOption].id);
        visible[activeManageOption].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" && !manageList.hidden && activeManageOption >= 0) {
        event.preventDefault();
        chooseManageOption(manageOptions.filter((option) => !option.hidden)[activeManageOption]);
      }
    });
    manageList.addEventListener("pointerdown", (event) => event.preventDefault());
    manageList.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const option = event.target.closest<HTMLElement>("[role=option]");
      if (option && !option.hidden) chooseManageOption(option);
    });
    manageModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => manageModal.close());
    manageModal.addEventListener("click", (event) => {
      if (event.target === manageModal && !this.saving) manageModal.close();
    });
    manageModal.addEventListener("close", closeManageOptions);
    manageForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const type = walletTypes.find((entry) => entry.toLocaleLowerCase() === manageSearch.value.trim().toLocaleLowerCase());
      if (!type) {
        manageSearch.setCustomValidity("Select a valid wallet.");
        manageSearch.reportValidity();
        return;
      }
      const result = addAccountWallet(this.wallets, managedPosition, type, manageBalance.valueAsNumber, this.catalog);
      if (result.error !== undefined) {
        manageError.textContent = result.error;
        manageError.hidden = false;
        return;
      }
      if (!await this.save("add_wallet", { position: managedPosition, type, balance: manageBalance.valueAsNumber, date: manageOpeningDate.value }, manageForm, manageModal)) return;
      manageModal.close();
      this.render();
      showToast("Wallet added.", "info");
    });
    const transactionModal = this.root.querySelector<HTMLDialogElement>("#transaction-modal")!;
    const transactionForm = this.root.querySelector<HTMLFormElement>("#transaction-form")!;
    const transactionDate = this.root.querySelector<HTMLInputElement>("#transaction-date")!;
    const transactionTitle = this.root.querySelector<HTMLInputElement>("#transaction-title")!;
    const transactionAmount = this.root.querySelector<HTMLInputElement>("#transaction-amount")!;
    const transactionCategory = this.root.querySelector<HTMLInputElement>("#transaction-category")!;
    const transactionCategoryField = this.root.querySelector<HTMLElement>("#transaction-category-field")!;
    const transactionWalletLabel = this.root.querySelector<HTMLElement>("#transaction-wallet-label")!;
    const transactionWalletHint = this.root.querySelector<HTMLElement>("#transaction-wallet-hint")!;
    const transactionDestinationField = this.root.querySelector<HTMLElement>("#transaction-destination-field")!;
    const transactionDetails = this.root.querySelector<HTMLElement>("#transaction-details")!;
    const transactionWalletsStep = this.root.querySelector<HTMLElement>("#transaction-wallets")!;
    const transactionReceiptStep = this.root.querySelector<HTMLElement>("#transaction-receipt")!;
    const transactionReceiptField = this.root.querySelector<HTMLElement>("#transaction-receipt-field")!;
    const transactionReceiptFile = this.root.querySelector<HTMLInputElement>("#transaction-receipt-file")!;
    const transactionReceiptDropzone = this.root.querySelector<HTMLLabelElement>("#transaction-receipt-dropzone")!;
    const transactionReceiptName = this.root.querySelector<HTMLElement>("#transaction-receipt-name")!;
    const transactionReceiptError = this.root.querySelector<HTMLElement>("#transaction-receipt-error")!;
    const transactionReceiptProgress = this.root.querySelector<HTMLElement>("#transaction-receipt-progress")!;
    const transactionNote = this.root.querySelector<HTMLTextAreaElement>("#transaction-note");
    const transactionProgress = this.root.querySelector<HTMLElement>("#transaction-progress")!;
    const transactionBack = this.root.querySelector<HTMLButtonElement>("#transaction-back")!;
    const transactionSubmit = this.root.querySelector<HTMLButtonElement>("#transaction-submit")!;
    let transactionType: Transaction["type"] = "expense";
    let transactionStep: 1 | 2 | 3 = 1;
    let selectedTransactionReceipt: File | null = null;
    let transactionCreation: TransactionReceiptCreation | null = null;
    const warnPendingTransaction = (event: BeforeUnloadEvent): void => {
      if (!transactionCreation) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnPendingTransaction);
    const categoryPicker = this.root.querySelector<HTMLElement>("#transaction-category-picker")!;
    const categoryList = this.root.querySelector<HTMLElement>("#transaction-categories")!;
    const categoryPopup = createPickerPopup(categoryList, transactionCategory);
    const categoryOptions = [...categoryList.querySelectorAll<HTMLElement>("[role=option]")];
    let activeCategory = -1;
    const closeCategories = (): void => {
      categoryPopup.close();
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
      if (categoryOptions.some((option) => !option.hidden)) categoryPopup.open();
      else categoryPopup.close();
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
      const collectionField = this.root.querySelector<HTMLElement>("#transaction-collection-field");
      if (collectionField) {
        collectionField.hidden = transactionType === "transfer" || (transactionType === "expense" && !this.collectionExpensesEnabled);
      }
      transactionCategoryField.hidden = transfer;
      transactionCategory.required = !transfer && !this.categoryEditsEnabled;
      transactionCategory.disabled = transfer;
      transactionDestinationField.hidden = !transfer;
      const amountFill = this.root.querySelector<HTMLElement>("#transaction-amount-fill")!;
      amountFill.hidden = !transfer || !amountFill.querySelector("button");
      amountFill.querySelectorAll("button").forEach((button) => {
        button.classList.remove("active");
        button.setAttribute("aria-pressed", "false");
      });
      transactionTitle.placeholder = transfer ? "e.g. Wallet transfer" : transactionType === "income" ? "e.g. Membership dues" : "e.g. Office supplies";
      closeCategories();
      transactionDestination.close();
      syncTransferWallets();
      transactionWalletLabel.textContent = transfer ? "From wallet" : transactionType === "income" ? "To wallet" : "From wallet";
      transactionWalletHint.hidden = transactionType === "income";
      this.root.querySelector<HTMLElement>("#transaction-modal-title")!.textContent =
        transfer ? "Transfer" : transactionType === "income" ? "Add income" : "Add expense";
      this.root.querySelector<HTMLElement>("#transaction-wallets-heading")!.textContent = transfer ? "Choose wallets" : "Choose wallet";
    };
    const syncTransferWallets = (): void => {
      const transfer = transactionType === "transfer";
      if (transfer && transactionWallet.value() && transactionWallet.value() === transactionDestination.value()) {
        transactionDestination.setValue("");
      }
      const availableWalletIds = new Set((transactionType !== "income"
        ? expenseTransactionWallets(this.wallets, transactionAmount.valueAsNumber)
        : transactionWallets(this.wallets)).map((wallet) => wallet.id));
      transactionWallet.filter((walletId) => availableWalletIds.has(walletId));
      transactionWallet.exclude(transfer ? transactionDestination.value() : "");
      transactionDestination.exclude(transfer ? transactionWallet.value() : "");
    };
    const transactionWallet = setupTransactionPicker(transactionModal, "transaction-wallet", "Select a wallet", syncTransferWallets);
    const transactionDestination = setupTransactionPicker(transactionModal, "transaction-destination", "Select a wallet", syncTransferWallets);
    const transactionMember = this.collectionMembersEnabled
      ? setupSearchPicker(transactionModal, "transaction-member") : null;
    const memberField = this.root.querySelector<HTMLElement>("#transaction-member-field");
    const payerCollection = (): Collection | undefined =>
      transactionType === "income" || (transactionType === "expense" && this.collectionReturnsEnabled)
      ? this.collections.find((entry) => entry.id === transactionCollection?.value()) : undefined;
    // Without set amounts the person can be typed in, listed or not, and may be left out.
    const takesNewNames = (collection: Collection | undefined): boolean =>
      this.collectionOpenAmountsEnabled && collection !== undefined && isOpenCollection(collection);
    const syncMemberField = (): void => {
      if (!transactionMember || !memberField) return;
      const collection = payerCollection();
      const expense = transactionType === "expense";
      const options = payerOptions(collection, expense);
      const open = takesNewNames(collection);
      memberField.hidden = !open && options.length === 0;
      labelPersonField(memberField, expense, open);
      transactionMember.setOptions(options);
    };
    // A name is required for some income. On an expense it only has to be a listed one, if anything is typed.
    const memberMissing = (): boolean =>
      Boolean(memberField && !memberField.hidden && !takesNewNames(payerCollection()) && !transactionMember?.value() &&
        (transactionType === "income" || transactionMember?.text()));
    const transactionCollection: ReturnType<typeof setupTransactionPicker> | null = this.collectionsEnabled
      ? setupTransactionPicker(transactionModal, "transaction-collection", "None", () => syncMemberField()) : null;
    transactionAmount.addEventListener("input", syncTransferWallets);
    // Transfers only: one tap fills a wallet's whole balance and picks it as the source.
    const amountFill = this.root.querySelector<HTMLElement>("#transaction-amount-fill")!;
    const fillButtons = [...amountFill.querySelectorAll<HTMLButtonElement>("button")];
    const syncAmountFill = (): void => {
      fillButtons.forEach((button) => {
        const chosen = transactionWallet.value() === button.dataset.walletId &&
          transactionAmount.valueAsNumber === Number(button.dataset.balance);
        button.classList.toggle("active", chosen);
        button.setAttribute("aria-pressed", String(chosen));
      });
    };
    fillButtons.forEach((button) => button.addEventListener("click", () => {
      transactionAmount.value = button.dataset.balance!;
      syncTransferWallets();
      transactionWallet.setValue(button.dataset.walletId!);
      syncTransferWallets();
      syncAmountFill();
      transactionAmount.dispatchEvent(new Event("input", { bubbles: true }));
    }));
    transactionAmount.addEventListener("input", syncAmountFill);
    // A repeated transaction is mostly filled in already, so it is all shown once more before saving.
    let repeating = false;
    const showSummary = (): void => {
      const summary = this.root.querySelector<HTMLElement>("#transaction-summary")!;
      summary.hidden = !repeating;
      const walletName = (id: string): string => this.wallets.find((wallet) => wallet.id === id)?.name ?? "";
      const collection = this.collections.find((entry) => entry.id === transactionCollection?.value());
      const person = memberField && !memberField.hidden ? transactionMember!.text() : "";
      const rows: [string, string][] = [
        ["Title", transactionTitle.value.trim()],
        ["Amount", `₱${formatAmount(transactionAmount.valueAsNumber)}`],
        ["Date", formatDateLabel(transactionDate.value)],
        ["Category", transactionType === "transfer" ? "" : transactionCategory.value.trim()],
        [transactionType === "income" ? "To wallet" : "From wallet", walletName(transactionWallet.value())],
        ["To wallet", transactionType === "transfer" ? walletName(transactionDestination.value()) : ""],
        ["Collection", transactionType === "transfer" ? "" : collection?.title ?? ""],
        [transactionType === "expense" ? "Returned to" : "Person", person],
      ];
      summary.innerHTML = rows.filter(([, value]) => value)
        .map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
    };
    const setTransactionStep = (step: 1 | 2 | 3, focus = true): void => {
      transactionStep = step;
      transactionDetails.hidden = step !== 1;
      transactionWalletsStep.hidden = step !== 2;
      transactionReceiptStep.hidden = step !== 3;
      if (step === 3) showSummary();
      transactionBack.hidden = step === 1;
      transactionSubmit.textContent = step === 3 ? "Create transaction" : "Next";
      transactionProgress.setAttribute("aria-valuenow", String(step - 1));
      transactionProgress.setAttribute("aria-valuetext", `Step ${step} of 3`);
      transactionProgress.querySelectorAll<HTMLElement>(".transaction-form__progress-pill").forEach((pill, index) => {
        pill.classList.toggle("is-complete", index < step - 1);
      });
      closeCategories();
      transactionWallet.close();
      transactionDestination.close();
      if (focus) {
        this.root.querySelector<HTMLElement>(step === 1 ? "#transaction-details-heading" :
          step === 2 ? "#transaction-wallets-heading" : "#transaction-receipt-heading")!.focus();
      }
    };
    const validateTransactionDetails = (): boolean => {
      transactionTitle.setCustomValidity(transactionTitle.value.trim() ? "" : "Enter a title.");
      transactionCategory.setCustomValidity(transactionType === "transfer" || this.categoryEditsEnabled ||
        transactionCategory.value.trim() ? "" : "Enter a category.");
      const fields = [transactionTitle, transactionAmount, transactionDate];
      if (transactionType !== "transfer") fields.push(transactionCategory);
      for (const field of fields) {
        if (!field.reportValidity()) return false;
      }
      if (memberMissing()) {
        showToast("Select a person from the list.", "error", transactionModal);
        transactionMember?.focus();
        return false;
      }
      return true;
    };
    const openTransaction = (type: Transaction["type"], date: string): void => {
      if (!this.receiptsEnabled || !this.transactionReceiptCreationEnabled) {
        showToast("Transaction creation with receipts is unavailable until the ledger backend is updated.", "error");
        return;
      }
      transactionForm.reset();
      repeating = false;
      if (transactionNote) transactionNote.readOnly = false;
      transactionCreation = null;
      selectedTransactionReceipt = null;
      transactionReceiptName.textContent = "No file selected";
      transactionReceiptError.hidden = true;
      transactionReceiptField.inert = false;
      transactionBack.disabled = false;
      transactionTitle.setCustomValidity("");
      transactionCategory.setCustomValidity("");
      transactionType = type;
      transactionWallet.setValue("");
      transactionDestination.setValue("");
      transactionCollection?.setValue("");
      syncMemberField();
      syncTransferWallets();
      closeCategories();
      transactionDate.value = date >= EARLIEST_LEDGER_DATE && date <= todayKey ? date : todayKey;
      updateTransactionType();
      setTransactionStep(1, false);
      transactionModal.showModal();
      if (!window.matchMedia("(pointer: coarse)").matches) transactionTitle.focus();
    };
    // Copies an earlier transaction, date included, into a new form. The person, note and receipt start empty.
    const repeatTransaction = (source: Transaction): void => {
      openTransaction(source.type, source.date);
      if (!transactionModal.open) return;
      repeating = true;
      transactionTitle.value = source.description;
      transactionAmount.value = String(source.amount);
      transactionCategory.value = source.category && source.category.toLocaleLowerCase() !== "initial balance" ? source.category : "";
      // A wallet or collection that can no longer be used is left for the officer to choose.
      const usable = new Set(transactionWallets(this.wallets).map((wallet) => wallet.id));
      const from = (source.type === "transfer" ? source.fromWalletId : source.walletId) ?? "";
      transactionWallet.setValue(usable.has(from) ? from : "");
      const to = source.toWalletId ?? "";
      transactionDestination.setValue(source.type === "transfer" && usable.has(to) ? to : "");
      const collection = this.collections.find((entry) => entry.id === source.collectionId && !entry.archived);
      if (collection && (source.type === "income" || this.collectionExpensesEnabled)) {
        transactionCollection?.setValue(collection.id);
      }
      syncMemberField();
      syncTransferWallets();
      // Straight to the receipt, unless something still has to be chosen.
      const incomplete = !transactionTitle.value.trim() || memberMissing() ||
        (transactionType !== "transfer" && !this.categoryEditsEnabled && !transactionCategory.value.trim());
      if (incomplete) transactionMember?.focus();
      else setTransactionStep(walletsChosen() ? 3 : 2);
    };
    const walletsChosen = (): boolean => Boolean(transactionWallet.value() &&
      (transactionType !== "transfer" || transactionDestination.value()));
    transactionBack.addEventListener("click", () => setTransactionStep(transactionStep === 3 ? 2 : 1));
    const allowTransactionClose = (): boolean => !this.saving && (!transactionCreation ||
      window.confirm("The transaction may already be saved without its receipt. Close and inspect the ledger before creating it again?"));
    transactionModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => {
      if (allowTransactionClose()) transactionModal.close();
    });
    transactionModal.addEventListener("click", (event) => {
      if (event.target === transactionModal && allowTransactionClose()) transactionModal.close();
    });
    transactionModal.addEventListener("cancel", (event) => {
      if (!allowTransactionClose()) event.preventDefault();
    });
    transactionModal.addEventListener("close", () => {
      if (transactionCreation) {
        transactionCreation = null;
        showToast("Inspect the ledger for the transaction and add its receipt before creating it again.", "error");
      }
      closeCategories();
      transactionWallet.close();
      transactionDestination.close();
      transactionCollection?.close();
      transactionMember?.close();
      transactionModal.querySelector(".toast-region")?.remove();
    });
    transactionForm.addEventListener("input", () => {
      transactionTitle.setCustomValidity("");
      transactionCategory.setCustomValidity("");
      transactionModal.querySelectorAll<HTMLElement>(".toast--error")
        .forEach((toast) => toast.dispatchEvent(new Event("toast:dismiss")));
    });
    const selectTransactionReceipt = (file: File | null): void => {
      selectedTransactionReceipt = null;
      transactionReceiptName.textContent = "No file selected";
      transactionReceiptError.hidden = true;
      if (!file) return;
      if (!RECEIPT_TYPES.has(file.type) || file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
        transactionReceiptFile.value = "";
        transactionReceiptError.textContent = RECEIPT_UPLOAD_ERROR;
        transactionReceiptError.hidden = false;
        return;
      }
      selectedTransactionReceipt = file;
      transactionReceiptName.textContent = file.name;
      transactionCreation?.replaceReceipt(file);
    };
    transactionReceiptFile.addEventListener("change", () =>
      selectTransactionReceipt(transactionReceiptFile.files?.[0] ?? null));
    const transactionReceiptCamera = this.root.querySelector<HTMLInputElement>("#transaction-receipt-camera")!;
    transactionReceiptCamera.addEventListener("change", () => {
      selectTransactionReceipt(transactionReceiptCamera.files?.[0] ?? null);
      transactionReceiptCamera.value = "";
    });
    transactionReceiptDropzone.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      transactionReceiptDropzone.classList.add("is-dragging");
    });
    transactionReceiptDropzone.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && transactionReceiptDropzone.contains(event.relatedTarget)) return;
      transactionReceiptDropzone.classList.remove("is-dragging");
    });
    transactionReceiptDropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      transactionReceiptDropzone.classList.remove("is-dragging");
      const files = event.dataTransfer?.files;
      transactionReceiptFile.value = "";
      if (!files || files.length !== 1) {
        selectTransactionReceipt(null);
        transactionReceiptError.textContent = "Drop one receipt file.";
        transactionReceiptError.hidden = false;
        return;
      }
      selectTransactionReceipt(files[0]);
    });
    transactionForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (this.saving) return;
      if (transactionStep === 1) {
        if (validateTransactionDetails()) setTransactionStep(repeating && walletsChosen() ? 3 : 2);
        return;
      }
      if (!transactionCreation) {
        if (![transactionTitle, transactionAmount, transactionDate, ...(transactionType === "transfer" ? [] : [transactionCategory])].every((field) => field.checkValidity()) || memberMissing()) {
          setTransactionStep(1);
          validateTransactionDetails();
          return;
        }
        if (!transactionWallet.value()) {
          setTransactionStep(2);
          showToast("Select an existing account wallet.", "error", transactionModal);
          transactionWallet.focus();
          return;
        }
        if (transactionType === "transfer" && !transactionDestination.value()) {
          setTransactionStep(2);
          showToast("Select a destination wallet.", "error", transactionModal);
          transactionDestination.focus();
          return;
        }
        const input = {
          id: crypto.randomUUID(),
          date: transactionDate.value,
          type: transactionType,
          description: transactionTitle.value,
          amount: transactionAmount.valueAsNumber,
          category: transactionCategory.value,
          walletId: transactionWallet.value(),
          toWalletId: transactionDestination.value(),
          note: transactionNote?.value.trim() ?? "",
        };
        const result = createTransaction(this.wallets, this.transactions, input);
        if (result.error !== undefined) {
          showToast(result.error, "error", transactionModal);
          return;
        }
        if (transactionStep === 2) {
          setTransactionStep(3);
          return;
        }
        if (!selectedTransactionReceipt) {
          transactionReceiptError.textContent = "Select a receipt file.";
          transactionReceiptError.hidden = false;
          transactionReceiptFile.focus();
          return;
        }
        // Use the category as stored (matching existing capitalisation), not the raw text.
        const { id: _id, note, ...rawPayload } = input;
        const payload = { ...rawPayload, category: result.transaction.category ?? "", ...(note ? { note } : {}) };
        const collectionId = transactionType === "transfer" || (transactionType === "expense" && !this.collectionExpensesEnabled)
          ? "" : transactionCollection?.value();
        const link = { collectionId, ...(memberField && !memberField.hidden
          ? payerLink(transactionMember!, payerCollection()?.members ?? []) : {}) };
        transactionCreation = new TransactionReceiptCreation(this.ledger,
          collectionId ? "create_collected_income" : "create_transaction",
          collectionId ? { ...payload, ...link } : payload, selectedTransactionReceipt);
      }
      if (!selectedTransactionReceipt) {
        transactionReceiptError.textContent = "Select a receipt file.";
        transactionReceiptError.hidden = false;
        return;
      }
      const date = transactionDate.value;
      const creation = transactionCreation;
      this.saving = true;
      this.sync?.request();
      transactionReceiptField.inert = true;
      if (transactionNote) transactionNote.readOnly = true;
      transactionBack.disabled = true;
      const close = transactionModal.querySelector<HTMLButtonElement>(".edit-modal__close")!;
      close.disabled = true;
      transactionSubmit.hidden = true;
      transactionReceiptProgress.hidden = false;
      setUploadStage(transactionReceiptProgress, creation.transactionCreated ? "uploading" : "saving");
      transactionReceiptProgress.focus();
      try {
        const snapshot = await creation.save((percent) =>
          setUploadStage(transactionReceiptProgress, percent === 100 ? "confirming" : "uploading", percent));
        if (!this.active || !transactionModal.isConnected) return;
        this.setSnapshot(snapshot);
        transactionCreation = null;
        transactionModal.close();
        this.cleanupDashboard?.();
        this.cleanupDashboard = null;
        this.renderDashboard(date);
        showToast("Transaction and receipt saved.", "info");
      } catch (error) {
        if (!(error instanceof LedgerRequestError)) console.error("Could not save the transaction and receipt.", error);
        if (this.active && transactionModal.isConnected) {
          const knownFailure = error instanceof LedgerRequestError && !error.outcomeUnknown;
          if (knownFailure && !creation.transactionCreated) {
            transactionCreation = null;
            transactionBack.disabled = false;
            transactionReceiptField.inert = false;
            if (transactionNote) transactionNote.readOnly = false;
          } else if (knownFailure && creation.transactionCreated) {
            transactionReceiptField.inert = false;
          }
          const detail = error instanceof LedgerRequestError
            ? explainBalanceError(error.message, this.wallets, this.transactions, creation.action, creation.payload)
            : "The outcome could not be confirmed.";
          showToast(creation.transactionCreated
            ? `Transaction saved; receipt not confirmed. ${detail} Retry the receipt.`
            : `${detail} Retry without changing the form if the outcome is uncertain.`, "error", transactionModal);
        }
      } finally {
        this.saving = false;
        transactionReceiptProgress.hidden = true;
        transactionSubmit.hidden = false;
        transactionSubmit.textContent = transactionCreation ? "Retry save" : "Create transaction";
        close.disabled = false;
        if (this.active && transactionModal.isConnected && transactionModal.open) transactionSubmit.focus();
      }
    });
    this.root.querySelectorAll<HTMLElement>(".fab-action").forEach((action) => {
      action.addEventListener("click", () => {
        const date = actionDate;
        setMenuOpen(false);
        if (action.dataset.action === "mock") {
          void this.fillWithMockData();
        } else if (action.dataset.action === "account") {
          accountForm.reset();
          accountOpeningDate.value = date >= EARLIEST_LEDGER_DATE && date <= todayKey ? date : todayKey;
          accountWallets.querySelectorAll<HTMLElement>("[data-wallet-type]:not([data-wallet-type='Cash'])").forEach((row) => row.remove());
          addWallet.disabled = false;
          closeWalletPicker();
          selectedPosition = "";
          positionValue.textContent = availablePositions.length === 0 ? "No positions available" : "Select a position";
          positionOptions.forEach((option) => option.setAttribute("aria-selected", "false"));
          accountPosition.removeAttribute("aria-invalid");
          setPositionListOpen(false);
          accountError.hidden = true;
          accountModal.showModal();
          if (availablePositions.length > 0 && !window.matchMedia("(pointer: coarse)").matches) accountPosition.focus();
        } else if (action.dataset.type === "income" || action.dataset.type === "expense" || action.dataset.type === "transfer") {
          openTransaction(action.dataset.type, date);
        }
      });
    });

    const actualToday = (): string => monthDates(monthIndex(ledgerToday()), ledgerToday())[0];
    // A backup always covers the whole ledger, even while a past date is open.
    setupRecords(this.root, () => ({ wallets: this.wallets, transactions: this.live.transactions, collections: this.live.collections ?? [] }), actualToday,
      this.receiptsEnabled ? async (transaction) => (await this.receiptCache.get(transaction)).blob : null);
    setupPastView(this.root, {
      date: this.pastDate,
      earliest: () => this.live.transactions.reduce((first, entry) => entry.date < first ? entry.date : first, EARLIEST_LEDGER_DATE),
      today: actualToday,
      show: (date) => this.showDate(date),
    });
    setupPasswordModal(this.root, this.changePassword, (message) => showToast(message, "info"));

    const logoutBtn = this.root.querySelector<HTMLButtonElement>("#logout-btn");
    logoutBtn?.addEventListener("click", async () => {
      logoutBtn.disabled = true;
      try {
        await this.onSignOut();
      } finally {
        logoutBtn.disabled = false;
      }
    });

    const search = this.root.querySelector<HTMLInputElement>("#tx-search");
    const dateToggle = this.root.querySelector<HTMLButtonElement>("#tx-date-toggle");
    const datePicker = this.root.querySelector<HTMLElement>("#tx-date-picker");
    const dateFrom = this.root.querySelector<HTMLInputElement>("#tx-date-from");
    const dateTo = this.root.querySelector<HTMLInputElement>("#tx-date-to");
    let acceptedDateFrom = "";
    let acceptedDateTo = "";
    const dateClear = this.root.querySelector<HTMLButtonElement>("#tx-date-clear");
    const collapseToggle = this.root.querySelector<HTMLButtonElement>("#tx-collapse-toggle");
    const chips = this.root.querySelectorAll<HTMLElement>(".transactions__filters .filter-chip");
    const searchControls = this.root.querySelector<HTMLElement>(".tx-search-controls")!;
    const transactionFilters = this.root.querySelector<HTMLElement>(".transactions__filters")!;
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
    let activeTypes = new Set(viewState?.activeTypes ?? []); // empty means All
    let selected = new Set(viewState?.selectedPositions === null || !viewState
      ? positions
      : viewState.selectedPositions.filter((position) => positions.includes(position)));
    let activeSearch = viewState?.activeSearch ?? "";
    if (viewState) {
      if (search) search.value = viewState.searchValue;
      if (dateFrom) dateFrom.value = acceptedDateFrom = viewState.dateFrom;
      if (dateTo) dateTo.value = acceptedDateTo = viewState.dateTo;
      collapseToggle?.setAttribute("aria-pressed", String(viewState.collapsed));
      if (collapseToggle) setCollapseLabel(collapseToggle, viewState.collapsed);
    }

    // One row per transaction, expanded on hover, focus or tap.
    let lastSwipeAt = 0;
    const resizing = new WeakMap<HTMLElement, Animation>();
    const TIMING = { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
    const GLIDING = ".tx-item__category, .tx-item__desc, .tx-item__member, .tx-item__amount";
    // Position within the card, so the card's own movement is not counted twice.
    const place = (element: HTMLElement, card: HTMLElement) => {
      const box = element.getBoundingClientRect();
      const origin = card.getBoundingClientRect();
      return { x: box.left - origin.left, y: box.top - origin.top, size: parseFloat(getComputedStyle(element).fontSize) };
    };
    const animateResize = (shells: HTMLElement[], change: () => void): void => {
      // Touch screens skip the per-part glide: it measures and animates every title, price and
      // name in the card on each tap, which is what made phones stutter. The card and its height still animate.
      const touch = window.matchMedia("(hover: none), (pointer: coarse)").matches;
      const items = shells.map((shell) => {
        const card = shell.querySelector<HTMLElement>(".tx-item")!;
        return { shell, card, parts: touch ? [] : [...card.querySelectorAll<HTMLElement>(GLIDING)] };
      });
      const measure = ({ shell, card }: (typeof items)[number]) => {
        const { paddingTop, paddingBottom, paddingLeft, paddingRight } = getComputedStyle(card);
        const { marginTop, marginBottom } = getComputedStyle(shell);
        return {
          card: { height: `${card.offsetHeight}px`, paddingTop, paddingBottom, paddingLeft, paddingRight },
          shell: { width: `${shell.offsetWidth}px`, marginTop, marginBottom },
        };
      };
      const before = items.map((item) => ({ ...measure(item), parts: item.parts.map((part) => place(part, item.card)) }));
      change();
      if (prefersReducedMotion()) return;
      items.forEach(({ shell, card, parts }) => {
        [shell, card, ...parts].forEach((element) => resizing.get(element)?.cancel());
        card.classList.toggle("is-tall", card.offsetHeight >= 180);
      });
      const after = items.map(measure);
      items.forEach(({ shell, card, parts }, index) => {
        const from = before[index];
        const to = after[index];
        if (!card.offsetHeight || from.card.height === to.card.height) return;
        resizing.set(card, card.animate([{ ...from.card, overflow: "hidden" }, { ...to.card, overflow: "hidden" }], TIMING));
        // An unchanged width and margin would still cost a layout pass on every frame.
        if (JSON.stringify(from.shell) !== JSON.stringify(to.shell)) {
          resizing.set(shell, shell.animate([from.shell, to.shell], TIMING));
        }
        // Measured with the animations on their first frame, so each part starts exactly where it was.
        parts.forEach((part, partIndex) => {
          const old = from.parts[partIndex];
          const now = place(part, card);
          if (!part.offsetWidth || !old.size) return;
          resizing.set(part, part.animate([
            { transformOrigin: "0 0", transform: `translate(${old.x - now.x}px, ${old.y - now.y}px) scale(${old.size / now.size})` },
            { transformOrigin: "0 0", transform: "none" },
          ], TIMING));
        });
      });
    };
    // Rows above the chosen one can close while it opens. Scrolling by the same amount on every
    // frame keeps the chosen row where it was clicked instead of letting it slide away.
    const holdInPlace = (element: HTMLElement, change: () => void): void => {
      let scroller: HTMLElement | null = element.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      const top = element.getBoundingClientRect().top;
      change();
      const until = performance.now() + TIMING.duration + 60;
      const correct = (): void => {
        if (!element.isConnected) return;
        const moved = element.getBoundingClientRect().top - top;
        if (moved) (scroller ?? window).scrollBy({ top: moved, behavior: "instant" });
        if (performance.now() < until) window.requestAnimationFrame(correct);
      };
      correct();
    };
    // Opening a row closes whichever other one was open.
    const openOnly = (shell: HTMLElement, open: boolean): void => {
      const others = [...list.querySelectorAll<HTMLElement>(".tx-item-shell.is-expanded")].filter((other) => other !== shell);
      holdInPlace(shell, () => animateResize([...others, shell], () => {
        others.forEach((other) => other.classList.remove("is-expanded"));
        shell.classList.toggle("is-expanded", open);
      }));
    };
    list.addEventListener("focusin", (event) => {
      if (!(event.target instanceof HTMLElement) || !event.target.matches(":focus-visible")) return;
      const shell = event.target.closest<HTMLElement>(".tx-item-shell");
      if (shell && !shell.classList.contains("is-expanded")) openOnly(shell, true);
    });
    // A click or tap opens a row; its top line closes it again. Hovering never moves anything.
    list.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest("button, a, summary, .tx-item__hover-zone, .tx-item__swipe-actions") || Date.now() - lastSwipeAt < 400) return;
      const shell = event.target.closest<HTMLElement>(".tx-item-shell");
      if (!shell) return;
      const open = !shell.classList.contains("is-expanded");
      // Selecting or reading the details of an open row must not close it.
      if (!open && (!event.target.closest(".tx-item__top") || window.getSelection()?.toString())) return;
      openOnly(shell, open);
    });
    // So does a click or tap on empty space. The dashboard is rebuilt on each render, so this listener goes with it.
    this.root.querySelector<HTMLElement>(".dashboard")!.addEventListener("click", (event) => {
      if (!isEmptySpace(event.target) || (event.target as Element).closest(".tx-item-shell") || Date.now() - lastSwipeAt < 400) return;
      const shell = list.querySelector<HTMLElement>(".tx-item-shell.is-expanded");
      if (!shell) return;
      const close = () => animateResize([shell], () => shell.classList.remove("is-expanded"));
      // When the open row is already scrolled past, everything below it stays where it is.
      if (shell.getBoundingClientRect().bottom < 0) holdInPlace(pagination, close);
      else close();
    });

    this.captureViewState = () => {
      const focused = document.activeElement;
      let focusSelector: string | null = null;
      if (focused instanceof HTMLElement && this.root.contains(focused)) {
        if (focused.id) focusSelector = `#${CSS.escape(focused.id)}`;
        else if (focused.matches(".account-card") && focused.dataset.position) {
          focusSelector = `.account-card[data-position="${CSS.escape(focused.dataset.position)}"]`;
        } else if (focused.matches(".filter-chip") && focused.dataset.filter) {
          focusSelector = `.filter-chip[data-filter="${CSS.escape(focused.dataset.filter)}"]`;
        } else if (focused.tagName === "BUTTON" && focused.getAttribute("aria-label")) {
          const selector = `button[aria-label="${CSS.escape(focused.getAttribute("aria-label")!)}"]`;
          if (this.root.querySelectorAll(selector).length === 1) focusSelector = selector;
        }
      }
      const selection = focused === search && search?.selectionStart !== null && search?.selectionEnd !== null
        && search?.selectionStart !== undefined && search?.selectionEnd !== undefined
        ? [search.selectionStart, search.selectionEnd] as [number, number]
        : null;
      return {
        selectedMonth,
        selectedPositions: selected.size === positions.length ? null : [...selected],
        activeTypes: [...activeTypes],
        activeSearch,
        searchValue: search?.value ?? "",
        dateFrom: dateFrom?.value ?? "",
        dateTo: dateTo?.value ?? "",
        collapsed: collapseToggle?.getAttribute("aria-pressed") === "true",
        openDates: Object.fromEntries([...list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section")]
          .map((section) => [section.dataset.date ?? "", section.open])),
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        dashboardScroll: this.root.querySelector<HTMLElement>(".dashboard")?.scrollTop ?? 0,
        focusSelector,
        selection,
      };
    };

    const searchMonthsFor = (rawTerm: string): number[] =>
      matchingSearchMonths(this.transactions, this.wallets, positions, selected, activeTypes, rawTerm, today);

    // One place decides what shows, so search and filter work together.
    const applyFilters = (): void => {
      const rawTerm = activeSearch;
      const sections = list.querySelectorAll<HTMLElement>(".tx-date-section");
      const rangeActive = Boolean(dateFrom?.value || dateTo?.value);
      const searchMonths = rawTerm && !rangeActive ? searchMonthsFor(rawTerm) : [];
      let totalVisible = 0;
      const filtering = Boolean(rawTerm || dateFrom?.value || dateTo?.value) ||
        activeTypes.size > 0 || selected.size !== positions.length;

      sections.forEach((section) => {
        const date = section.dataset.date ?? "";
        const matchesDateRange =
          (!dateFrom?.value || date >= dateFrom.value) &&
          (!dateTo?.value || date <= dateTo.value);
        const items = section.querySelectorAll<HTMLElement>(".tx-item");
        let sectionVisible = 0;
        const entering: HTMLElement[] = [];
        items.forEach((item) => {
          const matchesType = activeTypes.size === 0 || activeTypes.has(item.dataset.type ?? "");
          const transaction = transactionsById.get(item.dataset.transactionId ?? "");
          const matchesText = !rawTerm || (transaction !== undefined && matchesTransactionSearch(transaction, rawTerm));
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
        // A group header counts and totals only the cards that are showing; empty groups hide.
        section.querySelectorAll<HTMLElement>(".tx-group").forEach((group) => {
          const shown = [...group.querySelectorAll<HTMLElement>(".tx-item-shell")]
            .filter((shell) => shell.style.display !== "none")
            .flatMap((shell) => {
              const transaction = transactionsById.get(shell.querySelector<HTMLElement>(".tx-item")?.dataset.transactionId ?? "");
              return transaction ? [transaction] : [];
            });
          group.style.display = shown.length > 0 ? "" : "none";
          const summary = groupSummary(shown);
          const groupCount = group.querySelector<HTMLElement>(".tx-group__count");
          const groupTotal = group.querySelector<HTMLElement>(".tx-group__total");
          if (groupCount) groupCount.textContent = groupCountLabel(summary.count, summary.hasExpense);
          if (groupTotal) groupTotal.textContent = `${summary.total < 0 ? "−" : ""}₱${formatAmount(Math.abs(summary.total))}`;
        });
        const emptyDateMatches = !rawTerm && items.length === 0 && matchesDateRange;
        section.style.display =
          sectionVisible > 0 || emptyDateMatches || (!rawTerm && items.length > 0) ? "" : "none";
        const count = section.querySelector<HTMLElement>(".tx-date-count");
        if (count) count.textContent = `${sectionVisible} item${sectionVisible === 1 ? "" : "s"}`;
        const addCard = section.querySelector<HTMLButtonElement>(".tx-date-add-card");
        if (addCard) addCard.hidden = sectionVisible === 0;
        if (section instanceof HTMLDetailsElement && section.open) {
          animateTransactionItems(entering);
        }
      });

      const noSearchResults = Boolean(rawTerm) && totalVisible === 0;
      const noneSelected = positions.length > 0 && selected.size === 0;
      const hasNoTransactions = this.transactions.length === 0;
      searchControls.hidden = hasNoTransactions || noneSelected;
      transactionFilters.hidden = hasNoTransactions || noneSelected;
      if (noneSelected && datePicker) {
        datePicker.hidden = true;
        dateToggle?.setAttribute("aria-expanded", "false");
      }
      list.hidden = hasNoTransactions || noneSelected || ((rangeActive || Boolean(rawTerm)) && totalVisible === 0);
      pagination.hidden = hasNoTransactions || noneSelected || rangeActive ||
        (Boolean(rawTerm) && searchMonths.length <= 1) || noSearchResults;
      empty.hidden = totalVisible > 0 || (!filtering && !hasNoTransactions);
      if (empty.hidden) {
        return;
      }

      const items = list.querySelectorAll<HTMLElement>(".tx-item");
      const hasAny = items.length > 0;
      clearBtn.hidden = hasNoTransactions;
      clearBtn.textContent = noneSelected ? "Select all accounts" : "Reset filters";
      if (hasNoTransactions) {
        emptyTitle.textContent = "No transactions yet";
        emptyHint.textContent = !this.canWrite ? "No transactions have been recorded." : visiblePositions.length === 0
          ? "Create an account first to start adding transactions."
          : "Add a transaction with the + button to get started.";
      } else if (noneSelected) {
        emptyTitle.textContent = "No accounts selected";
        emptyHint.textContent = "Pick an account above to see its transactions.";
      } else if (rawTerm) {
        emptyTitle.textContent = "No matching transactions";
        emptyHint.textContent = `Nothing matches “${rawTerm}”. Try a different search or filter.`;
      } else if (activeTypes.size > 0) {
        emptyTitle.textContent = `No ${[...activeTypes].join(" or ")} transactions`;
        emptyHint.textContent = this.canWrite ? "Try another filter, or add one with the + button." : "Try another filter.";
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
      if (selected.size === positions.length && positions.length > 1) {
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
    const updateDateRange = (input: HTMLInputElement, isFrom: boolean): void => {
      if (!input.validity.valid) {
        input.value = isFrom ? acceptedDateFrom : acceptedDateTo;
        showToast(`Choose a date between ${formatDateLabel(dateBounds.min)} and ${formatDateLabel(dateBounds.max)}.`, "error");
        return;
      }
      if (isFrom) acceptedDateFrom = input.value;
      else acceptedDateTo = input.value;
      initializeMonth();
    };
    dateFrom?.addEventListener("change", () => updateDateRange(dateFrom, true));
    dateTo?.addEventListener("change", () => updateDateRange(dateTo, false));
    dateClear?.addEventListener("click", () => {
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
      acceptedDateFrom = "";
      acceptedDateTo = "";
      initializeMonth();
      dateFrom?.focus();
    });
    const closeDatePickerOnOutsideClick = (event: PointerEvent): void => {
      if (!datePicker?.isConnected) {
        document.removeEventListener("pointerdown", closeDatePickerOnOutsideClick);
        document.removeEventListener("pointerdown", closeAccountMenuOnOutsideClick);
        closeAccountMenus();
      } else if (event.target instanceof Node && !datePicker.contains(event.target) && !dateToggle?.contains(event.target)) {
        datePicker.hidden = true;
        dateToggle?.setAttribute("aria-expanded", "false");
      }
    };
    document.addEventListener("pointerdown", closeDatePickerOnOutsideClick);
    collapseToggle?.addEventListener("click", () => {
      const collapsed = collapseToggle.getAttribute("aria-pressed") !== "true";
      collapseToggle.setAttribute("aria-pressed", String(collapsed));
      setCollapseLabel(collapseToggle, collapsed);
      setDisclosures([...list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section")], !collapsed);
    });
    chips.forEach((chip) => {
      chip.addEventListener("click", () => toggleType(chip.dataset.filter ?? "all"));
    });
    clearBtn.addEventListener("click", () => {
      if (positions.length > 0 && selected.size === 0) {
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
      acceptedDateFrom = "";
      acceptedDateTo = "";
      selected = new Set(positions);
      activeTypes = new Set();
      initializeMonth();
      syncTypes();
      syncAccounts();
      search?.focus();
    });

    cards.forEach((card, i) => card.style.setProperty("--i", String(i)));
    const editModal = this.root.querySelector<HTMLDialogElement>("#edit-modal")!;
    const editForm = this.root.querySelector<HTMLFormElement>("#edit-form")!;
    const editAmount = this.root.querySelector<HTMLInputElement>("#edit-amount")!;
    const editReason = this.root.querySelector<HTMLInputElement>("#edit-reason")!;
    const editError = editForm.querySelector<HTMLElement>(".account-form__error")!;
    const actionsModal = this.root.querySelector<HTMLDialogElement>("#transaction-actions-modal")!;
    if (this.collectionsEnabled) {
      const collectionModal = this.root.querySelector<HTMLDialogElement>("#collection-modal")!;
      const collectionForm = this.root.querySelector<HTMLFormElement>("#collection-form")!;
      const collectionTitle = this.root.querySelector<HTMLInputElement>("#collection-title")!;
      const collectionTarget = this.root.querySelector<HTMLInputElement>("#collection-target")!;
      const collectionReason = this.root.querySelector<HTMLInputElement>("#collection-reason")!;
      const collectionReasonField = this.root.querySelector<HTMLElement>("#collection-reason-field")!;
      const linkModal = this.root.querySelector<HTMLDialogElement>("#collection-link-modal")!;
      const linkForm = this.root.querySelector<HTMLFormElement>("#collection-link-form")!;
      const linkMember = this.collectionMembersEnabled
        ? setupSearchPicker(linkModal, "collection-link-member") : null;
      const linkMemberField = this.root.querySelector<HTMLElement>("#collection-link-member-field");
      const linkCollection = (): Collection | undefined =>
        linkingTransaction?.type === "income" || (linkingTransaction?.type === "expense" && this.collectionReturnsEnabled)
        ? this.collections.find((entry) => entry.id === linkSelect.value()) : undefined;
      const syncLinkMember = (): void => {
        if (!linkMember || !linkMemberField) return;
        const collection = linkCollection();
        const expense = linkingTransaction?.type === "expense";
        const options = payerOptions(collection, expense);
        const open = this.collectionOpenAmountsEnabled && collection !== undefined && isOpenCollection(collection);
        linkMemberField.hidden = !open && options.length === 0;
        labelPersonField(linkMemberField, expense, open);
        linkMember.setOptions(options);
        if (collection && collection.id === linkingTransaction?.collectionId) {
          linkMember.setValue(linkingTransaction.collectionMemberId ?? SPONSOR);
        }
      };
      const linkSelect: ReturnType<typeof setupTransactionPicker> = setupTransactionPicker(linkModal, "collection-link-select", "None", () => syncLinkMember());
      const linkReason = this.root.querySelector<HTMLInputElement>("#collection-link-reason")!;
      let editingCollection: Collection | undefined;
      let linkingTransaction: Transaction | undefined;
      // People step; these elements only exist when the backend supports it.
      const peopleStep = this.root.querySelector<HTMLElement>("#collection-people");
      const detailsStep = this.root.querySelector<HTMLElement>("#collection-details")!;
      const names = this.root.querySelector<HTMLTextAreaElement>("#collection-names");
      const each = this.root.querySelector<HTMLInputElement>("#collection-each");
      const rows = this.root.querySelector<HTMLElement>("#collection-rows");
      const sponsors = this.root.querySelector<HTMLButtonElement>("#collection-sponsors");
      const back = this.root.querySelector<HTMLButtonElement>("#collection-back");
      const next = this.root.querySelector<HTMLButtonElement>("#collection-submit");
      let step: 1 | 2 = 1;
      let typedTarget = "";
      let goalFromPeople = false;
      // An empty amount means "no set amount" once the backend accepts it.
      const readGoal = (input: HTMLInputElement): number | null =>
        this.collectionOpenAmountsEnabled && input.value === "" && !input.validity.badInput ? null : input.valueAsNumber;
      const readPeople = (): (Omit<CollectionMember, "id"> & { id?: string })[] =>
        [...rows?.querySelectorAll<HTMLElement>(".collection-people__row") ?? []].map((row) => ({
          ...(row.dataset.memberId ? { id: row.dataset.memberId } : {}),
          name: row.querySelector<HTMLInputElement>('input[type="text"]')!.value.trim(),
          goal: readGoal(row.querySelector<HTMLInputElement>('input[type="number"]')!),
        }));
      const syncPeople = (): void => {
        if (!rows) return;
        const people = readPeople();
        const total = membersGoal(people.map((person) => ({ goal: person.goal || 0 })));
        // The goal follows the people's amounts while there are any, and returns to the typed value without them.
        const fromPeople = people.some((person) => person.goal !== null);
        if (fromPeople && !goalFromPeople) typedTarget = collectionTarget.value;
        if (fromPeople) collectionTarget.value = total ? String(total) : "";
        else if (goalFromPeople) collectionTarget.value = typedTarget;
        goalFromPeople = fromPeople;
        collectionTarget.readOnly = fromPeople;
        const count = `${people.length} ${people.length === 1 ? "person" : "people"}`;
        this.root.querySelector<HTMLElement>("#collection-people-total")!.textContent = !people.length ? ""
          : fromPeople ? `${count} · goal ₱${formatAmount(total)}` : `${count} · no set amounts`;
        sponsors!.disabled = !people.length;
        next!.textContent = step === 1 ? "Next" : people.length || editingCollection ? "Save collection" : "Skip and save";
      };
      const addPersonRow = (person: { id?: string; name: string; goal: number | null }): void => {
        const row = document.createElement("div");
        row.className = "collection-people__row";
        if (person.id) row.dataset.memberId = person.id;
        row.innerHTML = `<input type="text" maxlength="100" aria-label="Name" value="${escapeHtml(person.name)}" />
          <div class="amount-input"><span aria-hidden="true">₱</span><input type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="Amount for ${escapeHtml(person.name)} in PHP" value="${person.goal ?? ""}" /></div>
          <button class="account-form__remove-wallet" type="button" aria-label="Remove ${escapeHtml(person.name)}">×</button>`;
        const remove = row.querySelector("button")!;
        if (person.id && this.transactions.some((entry) => entry.collectionMemberId === person.id)) {
          remove.disabled = true;
          remove.title = "This person has linked transactions.";
        }
        remove.addEventListener("click", () => {
          row.remove();
          syncPeople();
          names!.focus();
        });
        rows!.append(row);
      };
      const setCollectionStep = (value: 1 | 2): void => {
        step = value;
        detailsStep.hidden = step !== 1;
        if (!peopleStep) return;
        peopleStep.hidden = step !== 2;
        back!.hidden = step === 1;
        collectionReasonField.hidden = !editingCollection || step !== 2;
        const progress = this.root.querySelector<HTMLElement>("#collection-progress")!;
        progress.setAttribute("aria-valuenow", String(step - 1));
        progress.setAttribute("aria-valuetext", `Step ${step} of 2`);
        progress.querySelectorAll<HTMLElement>(".transaction-form__progress-pill").forEach((pill, index) => {
          pill.classList.toggle("is-complete", index < step - 1);
        });
        syncPeople();
      };
      back?.addEventListener("click", () => setCollectionStep(1));
      rows?.addEventListener("input", syncPeople);
      sponsors?.addEventListener("click", () => {
        const allowed = sponsors.getAttribute("aria-pressed") !== "true";
        sponsors.setAttribute("aria-pressed", String(allowed));
        sponsors.classList.toggle("active", allowed);
      });
      this.root.querySelector<HTMLButtonElement>("#collection-add-people")?.addEventListener("click", () => {
        const added = parseMemberNames(names!.value).map((name) => ({ name, goal: readGoal(each!) }));
        const problem = added.length ? membersError([...readPeople(), ...added], this.collectionOpenAmountsEnabled) : "Enter at least one name.";
        if (problem) {
          showToast(problem, "error", collectionModal);
          return;
        }
        added.forEach(addPersonRow);
        names!.value = "";
        syncPeople();
      });
      const openCollection = (collection?: Collection): void => {
        editingCollection = collection;
        collectionForm.reset();
        collectionTitle.value = collection?.title ?? "";
        collectionTarget.value = collection?.target == null ? "" : String(collection.target);
        collectionReasonField.hidden = !collection;
        collectionReason.required = Boolean(collection);
        this.root.querySelector<HTMLElement>("#collection-modal-title")!.textContent = collection ? "Edit collection" : "Add collection";
        if (rows) {
          rows.replaceChildren();
          goalFromPeople = false;
          typedTarget = "";
          collectionTarget.readOnly = false;
          collection?.members?.forEach(addPersonRow);
          sponsors!.setAttribute("aria-pressed", String(collection?.acceptsSponsors === true));
          sponsors!.classList.toggle("active", collection?.acceptsSponsors === true);
          setCollectionStep(1);
        }
        collectionModal.showModal();
      };
      this.root.querySelector<HTMLButtonElement>("#collection-add")?.addEventListener("click", () => openCollection());
      this.root.querySelectorAll<HTMLButtonElement>("[data-collection-edit]").forEach((button) => {
        button.addEventListener("click", () => {
          const collection = this.collections.find((entry) => entry.id === button.dataset.collectionEdit);
          if (collection) {
            closeAccountMenus();
            button.closest<HTMLElement>(".collection-card")!.querySelector<HTMLButtonElement>(".account-card__menu-toggle")!.focus();
            openCollection(collection);
          }
        });
      });
      if (this.collectionLifecycleEnabled) {
        const modal = this.root.querySelector<HTMLDialogElement>("#collection-lifecycle-modal")!;
        const form = this.root.querySelector<HTMLFormElement>("#collection-lifecycle-form")!;
        const reason = this.root.querySelector<HTMLInputElement>("#collection-lifecycle-reason")!;
        let selected: Collection | undefined;
        let selectedAction: "archive" | "restore" | "delete" = "archive";
        this.root.querySelectorAll<HTMLButtonElement>("[data-collection-lifecycle]").forEach((button) => {
          button.addEventListener("click", () => {
            selected = this.collections.find((entry) => entry.id === button.dataset.collectionId);
            const action = button.dataset.collectionLifecycle;
            if (!selected || (action !== "archive" && action !== "restore" && action !== "delete")) {
              showToast("The collection could not be found.", "error");
              return;
            }
            selectedAction = action;
            closeAccountMenus();
            button.closest<HTMLElement>(".collection-card")!.querySelector<HTMLButtonElement>(".account-card__menu-toggle")!.focus();
            form.reset();
            const label = action === "archive" ? "Archive" : action === "restore" ? "Restore" : "Delete";
            this.root.querySelector<HTMLElement>("#collection-lifecycle-title")!.textContent = `${label} collection`;
            this.root.querySelector<HTMLElement>("#collection-lifecycle-description")!.textContent =
              action === "archive" ? `Archive ${selected.title}? Its transactions remain in the ledger, and its goal is excluded from projections.`
                : action === "restore" ? `Restore ${selected.title} so it can accept income and contribute to projections again?`
                : `Delete ${selected.title}? Only collections with no linked transactions can be deleted. Its audit history will be retained.`;
            this.root.querySelector<HTMLButtonElement>("#collection-lifecycle-submit")!.textContent = `${label} collection`;
            modal.showModal();
          });
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (!selected) {
            showToast("The collection could not be found.", "error", modal);
            return;
          }
          if (!reason.value.trim()) {
            showToast("Enter a reason for the change.", "error", modal);
            return;
          }
          const payload = { collectionId: selected.id, expectedTitle: selected.title, expectedTarget: selected.target,
            expectedArchived: Boolean(selected.archived), reason: reason.value.trim() };
          if (!await this.save(selectedAction === "delete" ? "delete_collection" : "set_collection_archived",
            selectedAction === "delete" ? payload : { ...payload, archived: selectedAction === "archive" }, form, modal)) return;
          modal.close();
          const state = this.captureViewState?.();
          this.cleanupDashboard?.();
          this.renderDashboard(undefined, state);
          showToast(selectedAction === "delete" ? "Collection deleted." : selectedAction === "archive" ? "Collection archived." : "Collection restored.", "info");
        });
        modal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => modal.close());
        modal.addEventListener("click", (event) => { if (event.target === modal && !this.saving) modal.close(); });
      }
      collectionForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const title = collectionTitle.value.trim();
        if (peopleStep && step === 1) {
          if (!title) {
            showToast("Enter a title.", "error", collectionModal);
            collectionTitle.focus();
            return;
          }
          setCollectionStep(2);
          this.root.querySelector<HTMLElement>("#collection-people-heading")!.focus();
          return;
        }
        const people = readPeople();
        if (peopleStep) {
          const problem = names!.value.trim() ? "Select Add people, or clear the list of names."
            : membersError(people, this.collectionOpenAmountsEnabled);
          if (problem) {
            showToast(problem, "error", collectionModal);
            return;
          }
        }
        const target = people.some((person) => person.goal !== null) ? membersGoal(people)
          : collectionTarget.value === "" && this.collectionGoalsOptional ? null : collectionTarget.valueAsNumber;
        if (!title || (target !== null && (!Number.isFinite(target) || target <= 0 ||
            !Number.isSafeInteger(Math.round(target * 100)) || Math.abs(target * 100 - Math.round(target * 100)) > 0.000001)) ||
            (editingCollection && !collectionReason.value.trim())) {
          showToast("Enter a title, a valid goal if provided, and a reason for edits.", "error", collectionModal);
          return;
        }
        const membership = peopleStep
          ? { members: people, acceptsSponsors: people.length > 0 && sponsors!.getAttribute("aria-pressed") === "true" } : {};
        const payload = editingCollection
          ? { collectionId: editingCollection.id, title, target, reason: collectionReason.value.trim(),
              expectedTitle: editingCollection.title, expectedTarget: editingCollection.target, ...membership,
              ...(peopleStep ? { expectedMembers: editingCollection.members ?? [],
                expectedAcceptsSponsors: editingCollection.acceptsSponsors === true } : {}) }
          : { title, target, ...membership };
        if (!await this.save(editingCollection ? "edit_collection" : "create_collection", payload, collectionForm, collectionModal)) return;
        collectionModal.close();
        const state = this.captureViewState?.();
        this.cleanupDashboard?.();
        this.renderDashboard(undefined, state);
        showToast("Collection saved.", "info");
      });
      const openCollectionLink = (transactionId: string): void => {
        linkingTransaction = this.transactions.find((entry) => entry.id === transactionId);
        if (!linkingTransaction || linkingTransaction.type === "transfer" || linkingTransaction.void ||
            (linkingTransaction.type === "expense" && !this.collectionExpensesEnabled)) {
          showToast("The transaction could not be found.", "error");
          return;
        }
        linkForm.reset();
        linkSelect.filter((value) => !value || value === linkingTransaction?.collectionId ||
          this.collections.some((collection) => collection.id === value && !collection.archived));
        linkSelect.setValue(linkingTransaction.collectionId ?? "");
        syncLinkMember();
        linkModal.showModal();
      };
      this.root.querySelector<HTMLButtonElement>("#action-collection")!.addEventListener("click", () => {
        const transactionId = actionCard?.dataset.transactionId ?? "";
        actionsModal.close();
        openCollectionLink(transactionId);
      });
      linkForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!linkingTransaction) return;
        if (!linkReason.value.trim()) {
          showToast("Enter a reason for the change.", "error", linkModal);
          return;
        }
        const collection = linkCollection();
        const open = this.collectionOpenAmountsEnabled && collection !== undefined && isOpenCollection(collection);
        const payer = linkMemberField && !linkMemberField.hidden ? payerLink(linkMember!, collection?.members ?? []) : {};
        if (linkMemberField && !linkMemberField.hidden && !open && !linkMember!.value() &&
            (linkingTransaction.type === "income" || linkMember!.text())) {
          showToast("Select a person from the list.", "error", linkModal);
          linkMember!.focus();
          return;
        }
        if (!await this.save("set_transaction_collection", {
          transactionId: linkingTransaction.id, collectionId: linkSelect.value(),
          expectedCollectionId: linkingTransaction.collectionId ?? "", reason: linkReason.value.trim(),
          ...(linkMember ? { memberId: "", ...payer,
            expectedMemberId: linkingTransaction.collectionMemberId ?? "" } : {}),
        }, linkForm, linkModal)) return;
        linkModal.close();
        const state = this.captureViewState?.();
        this.cleanupDashboard?.();
        this.renderDashboard(undefined, state);
        showToast("Collection link saved.", "info");
      });
      for (const modal of [collectionModal, linkModal]) {
        modal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => modal.close());
        modal.addEventListener("click", (event) => { if (event.target === modal && !this.saving) modal.close(); });
      }
      linkModal.addEventListener("close", () => {
        linkSelect.close();
        linkMember?.close();
      });
    }
    const receiptModal = this.root.querySelector<HTMLDialogElement>("#receipt-modal")!;
    const showReceiptError = (error: unknown): void => {
      if (!(error instanceof LedgerRequestError)) console.error("Could not open the receipt.", error);
      showToast(error instanceof LedgerRequestError ? error.message : "Could not open the receipt.", "error",
        receiptModal.open ? receiptModal : undefined);
    };
    const receiptViewer = setupReceiptViewer(receiptModal, {
      cache: this.receiptCache,
      transactions: () => receiptTransactions(this.transactions),
      onError: showReceiptError,
      details: (transaction) => {
        const collection = this.collections.find((entry) => entry.id === transaction.collectionId);
        const rows: [string, string][] = [
          ["Title", `${transaction.description}${transaction.void ? " (voided)" : ""}`],
          ["Amount", formatTransactionAmount(transaction.type, transaction.amount)],
          ["Date", formatDateLabel(transaction.date)],
          [transaction.type === "transfer" ? "Wallets" : "Wallet", transaction.type === "transfer"
            ? `${transaction.fromWallet ?? ""} to ${transaction.toWallet ?? ""}` : transaction.wallet ?? ""],
          ["Category", transaction.category ?? ""],
          ["Collection", collection?.title ?? ""],
          ["Person", collection?.members?.find((member) => member.id === transaction.collectionMemberId)?.name ?? ""],
          ["ID", transaction.id],
        ];
        return rows.filter(([, value]) => value);
      },
    });
    receiptModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => receiptModal.close());
    receiptModal.addEventListener("click", (event) => { if (event.target === receiptModal) receiptModal.close(); });
    const voidModal = this.root.querySelector<HTMLDialogElement>("#void-modal")!;
    const voidForm = this.root.querySelector<HTMLFormElement>("#void-form")!;
    const voidAmount = this.root.querySelector<HTMLInputElement>("#void-amount")!;
    const voidReason = this.root.querySelector<HTMLInputElement>("#void-reason")!;
    const voidError = voidForm.querySelector<HTMLElement>(".account-form__error")!;
    const receiptForm = this.root.querySelector<HTMLFormElement>("#receipt-form")!;
    const editKind = this.root.querySelector<HTMLElement>(".edit-kind");
    const editKindAmount = this.root.querySelector<HTMLButtonElement>("#edit-kind-amount");
    const editKindCategory = this.root.querySelector<HTMLButtonElement>("#edit-kind-category")!;
    const editKindReceipt = this.root.querySelector<HTMLButtonElement>("#edit-kind-receipt");
    const receiptFile = this.root.querySelector<HTMLInputElement>("#receipt-file")!;
    const receiptDropzone = this.root.querySelector<HTMLLabelElement>("#receipt-dropzone")!;
    const receiptFileName = this.root.querySelector<HTMLElement>("#receipt-file-name")!;
    const receiptReason = this.root.querySelector<HTMLInputElement>("#receipt-reason")!;
    const receiptReasonField = this.root.querySelector<HTMLElement>("#receipt-reason-field")!;
    const receiptError = receiptForm.querySelector<HTMLElement>(".account-form__error")!;
    const receiptProgress = receiptForm.querySelector<HTMLElement>(".receipt-upload-progress")!;
    const receiptFields = receiptForm.querySelectorAll<HTMLElement>(".account-form__field");
    const editKindTitle = this.root.querySelector<HTMLButtonElement>("#edit-kind-title");
    const editKindNote = this.root.querySelector<HTMLButtonElement>("#edit-kind-note");
    const editNoteForm = this.root.querySelector<HTMLFormElement>("#edit-note-form")!;
    const editNote = this.root.querySelector<HTMLTextAreaElement>("#edit-note")!;
    const editNoteReason = this.root.querySelector<HTMLInputElement>("#edit-note-reason")!;
    const editNoteError = editNoteForm.querySelector<HTMLElement>(".account-form__error")!;
    const editKindDate = this.root.querySelector<HTMLButtonElement>("#edit-kind-date");
    const editDateForm = this.root.querySelector<HTMLFormElement>("#edit-date-form")!;
    const editDate = this.root.querySelector<HTMLInputElement>("#edit-date")!;
    const editDateReason = this.root.querySelector<HTMLInputElement>("#edit-date-reason")!;
    const editDateError = editDateForm.querySelector<HTMLElement>(".account-form__error")!;
    const editTitleForm = this.root.querySelector<HTMLFormElement>("#edit-title-form")!;
    const editTitle = this.root.querySelector<HTMLInputElement>("#edit-title")!;
    const editTitleReason = this.root.querySelector<HTMLInputElement>("#edit-title-reason")!;
    const editTitleError = editTitleForm.querySelector<HTMLElement>(".account-form__error")!;
    const editCategoryForm = this.root.querySelector<HTMLFormElement>("#edit-category-form")!;
    const editCategory = this.root.querySelector<HTMLInputElement>("#edit-category")!;
    const editCategoryReason = this.root.querySelector<HTMLInputElement>("#edit-category-reason")!;
    const editCategoryError = editCategoryForm.querySelector<HTMLElement>(".account-form__error")!;
    let actionCard: HTMLElement | null = null;
    let editingTransactionId = "";
    let voidingTransaction: Transaction | null = null;
    let receiptTransaction: Transaction | null = null;
    let receiptRequestId = "";
    let selectedReceiptFile: File | null = null;
    const prepareReceipt = (transaction: Transaction): void => {
      receiptTransaction = transaction;
      receiptRequestId = crypto.randomUUID();
      receiptForm.reset();
      selectedReceiptFile = null;
      receiptFileName.textContent = "No file selected";
      receiptDropzone.classList.remove("is-dragging");
      receiptReasonField.hidden = !transaction.hasReceipt;
      receiptReason.required = transaction.hasReceipt === true;
      receiptError.hidden = true;
    };
    // Sizes and positions the sliding highlight from the options currently shown.
    // Returns how many options are visible.
    const updateEditKindIndicator = (): number => {
      if (!editKind) return 0;
      const options = [...editKind.querySelectorAll<HTMLButtonElement>(".edit-kind__option")].filter((option) => !option.hidden);
      const index = Math.max(0, options.findIndex((option) => option.getAttribute("aria-pressed") === "true"));
      editKind.style.setProperty("--edit-count", String(options.length));
      editKind.style.setProperty("--edit-index", String(index));
      return options.length;
    };
    const selectEditKind = (kind: "amount" | "title" | "date" | "category" | "receipt" | "note"): void => {
      editNoteForm.hidden = kind !== "note";
      editKindNote?.setAttribute("aria-pressed", String(kind === "note"));
      editForm.hidden = kind !== "amount";
      editTitleForm.hidden = kind !== "title";
      editDateForm.hidden = kind !== "date";
      editKindDate?.setAttribute("aria-pressed", String(kind === "date"));
      editCategoryForm.hidden = kind !== "category";
      receiptForm.hidden = kind !== "receipt";
      editKindAmount?.setAttribute("aria-pressed", String(kind === "amount"));
      editKindTitle?.setAttribute("aria-pressed", String(kind === "title"));
      editKindCategory.setAttribute("aria-pressed", String(kind === "category"));
      editKindReceipt?.setAttribute("aria-pressed", String(kind === "receipt"));
      updateEditKindIndicator();
    };
    editKindAmount?.addEventListener("click", () => selectEditKind("amount"));
    editKindTitle?.addEventListener("click", () => selectEditKind("title"));
    editKindNote?.addEventListener("click", () => selectEditKind("note"));
    editKindDate?.addEventListener("click", () => selectEditKind("date"));
    editKindCategory.addEventListener("click", () => selectEditKind("category"));
    editKindReceipt?.addEventListener("click", () => selectEditKind("receipt"));
    const selectReceiptFile = (file: File | null): void => {
      receiptRequestId = crypto.randomUUID();
      selectedReceiptFile = null;
      receiptFileName.textContent = "No file selected";
      receiptError.hidden = true;
      if (!file) return;
      if (!RECEIPT_TYPES.has(file.type) || file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
        receiptFile.value = "";
        receiptError.textContent = RECEIPT_UPLOAD_ERROR;
        receiptError.hidden = false;
        return;
      }
      selectedReceiptFile = file;
      receiptFileName.textContent = file.name;
    };
    receiptFile.addEventListener("change", () => selectReceiptFile(receiptFile.files?.[0] ?? null));
    const receiptCamera = this.root.querySelector<HTMLInputElement>("#receipt-camera")!;
    receiptCamera.addEventListener("change", () => {
      selectReceiptFile(receiptCamera.files?.[0] ?? null);
      receiptCamera.value = "";
    });
    receiptDropzone.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      receiptDropzone.classList.add("is-dragging");
    });
    receiptDropzone.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && receiptDropzone.contains(event.relatedTarget)) return;
      receiptDropzone.classList.remove("is-dragging");
    });
    receiptDropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      receiptDropzone.classList.remove("is-dragging");
      const files = event.dataTransfer?.files;
      receiptFile.value = "";
      if (!files || files.length !== 1) {
        selectReceiptFile(null);
        receiptError.textContent = "Drop one receipt file.";
        receiptError.hidden = false;
        return;
      }
      selectReceiptFile(files[0]);
    });
    receiptForm.addEventListener("input", () => {
      receiptRequestId = crypto.randomUUID();
      receiptError.hidden = true;
    });
    receiptForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!receiptTransaction || !this.canWrite || this.saving) return;
      const file = selectedReceiptFile;
      const reason = receiptReason.value.trim();
      if (!file) {
        receiptError.textContent = "Select a receipt file.";
        receiptError.hidden = false;
        return;
      }
      if (receiptTransaction.hasReceipt && !reason) {
        receiptError.textContent = "Enter a reason for changing the receipt.";
        receiptError.hidden = false;
        return;
      }
      const transaction = receiptTransaction;
      const input = {
        file, reason, title: transaction.description,
        version: transaction.editHistory.filter((edit) => edit.kind === "receipt").length + 1,
      };
      this.saving = true;
      this.sync?.request();
      receiptFields.forEach((field) => { field.inert = true; });
      const submit = receiptForm.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      const close = editModal.querySelector<HTMLButtonElement>(".edit-modal__close")!;
      submit.hidden = true;
      receiptProgress.hidden = false;
      setUploadStage(receiptProgress, "uploading");
      receiptProgress.focus();
      close.disabled = true;
      if (editKind) editKind.inert = true;
      const preventCancel = (cancel: Event): void => cancel.preventDefault();
      editModal.addEventListener("cancel", preventCancel);
      try {
        const snapshot = await this.ledger.setReceipt(receiptRequestId, transaction.id, input, (percent) =>
          setUploadStage(receiptProgress, percent === 100 ? "confirming" : "uploading", percent));
        if (!this.active || !editModal.isConnected) return;
        this.setSnapshot(snapshot);
        editModal.close();
        this.cleanupDashboard?.();
        this.cleanupDashboard = null;
        this.renderDashboard(transaction.date);
        showToast("Receipt saved.", "info");
      } catch (error) {
        if (!(error instanceof LedgerRequestError)) console.error("Could not save the receipt.", error);
        if (this.active && editModal.isConnected) {
          showToast(error instanceof LedgerRequestError ? error.message :
            "Could not confirm the receipt. Retry without changing the form.", "error", editModal);
        }
      } finally {
        this.saving = false;
        receiptFields.forEach((field) => { field.inert = false; });
        receiptProgress.hidden = true;
        submit.hidden = false;
        close.disabled = false;
        if (editKind) editKind.inert = false;
        editModal.removeEventListener("cancel", preventCancel);
        if (this.active && editModal.isConnected && editModal.open) submit.focus();
      }
    });
    editCategoryForm.addEventListener("input", () => { editCategoryError.hidden = true; });
    editCategoryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const transaction = this.transactions.find((item) => item.id === editingTransactionId);
      if (!transaction) {
        editCategoryError.textContent = "The transaction could not be found.";
        editCategoryError.hidden = false;
        return;
      }
      const result = editTransactionCategory(transaction, editCategory.value, editCategoryReason.value);
      if (result.error !== undefined) {
        editCategoryError.textContent = result.error;
        editCategoryError.hidden = false;
        return;
      }
      if (!await this.save("edit_transaction", {
        transactionId: transaction.id,
        category: editCategory.value.trim() || null,
        expectedCategory: transaction.category ?? null,
        reason: editCategoryReason.value,
      }, editCategoryForm, editModal)) return;
      editModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(transaction.date);
      showToast("Category updated.", "info");
    });
    editDateForm.addEventListener("input", () => { editDateError.hidden = true; });
    editDateForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const transaction = this.transactions.find((item) => item.id === editingTransactionId);
      if (!transaction) {
        editDateError.textContent = "The transaction could not be found.";
        editDateError.hidden = false;
        return;
      }
      const today = monthDates(monthIndex(ledgerToday()), ledgerToday())[0];
      const result = editTransactionDate(transaction, editDate.value, editDateReason.value, EARLIEST_LEDGER_DATE, today);
      if (result.error !== undefined) {
        editDateError.textContent = result.error;
        editDateError.hidden = false;
        return;
      }
      if (!await this.save("edit_transaction", {
        transactionId: transaction.id, date: editDate.value, expectedDate: transaction.date,
        reason: editDateReason.value,
      }, editDateForm, editModal)) return;
      editModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(editDate.value);
      showToast("Date updated.", "info");
    });
    editTitleForm.addEventListener("input", () => { editTitleError.hidden = true; });
    editTitleForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const transaction = this.transactions.find((item) => item.id === editingTransactionId);
      if (!transaction) {
        editTitleError.textContent = "The transaction could not be found.";
        editTitleError.hidden = false;
        return;
      }
      const result = editTransactionTitle(transaction, editTitle.value, editTitleReason.value);
      if (result.error !== undefined) {
        editTitleError.textContent = result.error;
        editTitleError.hidden = false;
        return;
      }
      if (!await this.save("edit_transaction", {
        transactionId: transaction.id, title: editTitle.value.trim(), expectedTitle: transaction.description,
        reason: editTitleReason.value,
      }, editTitleForm, editModal)) return;
      editModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(transaction.date);
      showToast("Title updated.", "info");
    });
    editNoteForm.addEventListener("input", () => { editNoteError.hidden = true; });
    editNoteForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const transaction = this.transactions.find((item) => item.id === editingTransactionId);
      if (!transaction) {
        editNoteError.textContent = "The transaction could not be found.";
        editNoteError.hidden = false;
        return;
      }
      const result = editTransactionNote(transaction, editNote.value, editNoteReason.value);
      if (result.error !== undefined) {
        editNoteError.textContent = result.error;
        editNoteError.hidden = false;
        return;
      }
      if (!await this.save("edit_transaction", {
        transactionId: transaction.id, note: editNote.value.trim(), expectedNote: transaction.note ?? "",
        reason: editNoteReason.value,
      }, editNoteForm, editModal)) return;
      editModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(transaction.date);
      showToast("Note updated.", "info");
    });
    const openEditModal = (card: HTMLElement): void => {
      const transaction = this.transactions.find((item) => item.id === card.dataset.transactionId);
      if (!transaction || transaction.void) {
        showToast("The transaction could not be found.", "error");
        return;
      }
      editingTransactionId = transaction.id;
      editForm.reset();
      editCategoryForm.reset();
      prepareReceipt(transaction);
      selectEditKind("amount");
      editAmount.value = String(transaction.amount);
      editCategory.value = transaction.category ?? "";
      editTitleForm.reset();
      editTitle.value = transaction.description;
      editNoteForm.reset();
      editNote.value = transaction.note ?? "";
      editNoteError.hidden = true;
      editDateForm.reset();
      editDate.value = transaction.date;
      editDateError.hidden = true;
      editTitleError.hidden = true;
      editError.hidden = true;
      editCategoryError.hidden = true;
      editKindCategory.hidden = transaction.type === "transfer" || !this.categoryEditsEnabled;
      if (editKind) editKind.hidden = updateEditKindIndicator() === 1;
      this.root.querySelector<HTMLElement>("#edit-modal-title")!.textContent = `Edit ${transaction.description}`;
      editModal.showModal();
      if (!window.matchMedia("(pointer: coarse)").matches) editAmount.focus();
    };
    const openVoidModal = (card: HTMLElement): void => {
      const transaction = this.transactions.find((item) => item.id === card.dataset.transactionId);
      if (!transaction || transaction.void) {
        showToast("The transaction could not be found.", "error");
        return;
      }
      voidForm.reset();
      voidingTransaction = transaction;
      voidError.hidden = true;
      voidAmount.value = String(transaction.amount);
      this.root.querySelector<HTMLElement>("#void-modal-title")!.textContent = `Void ${transaction.description}`;
      voidModal.showModal();
      if (!window.matchMedia("(pointer: coarse)").matches) voidReason.focus();
    };
    const openActionsModal = (card: HTMLElement): void => {
      const transaction = transactionsById.get(card.dataset.transactionId ?? "");
      if (!transaction || transaction.void) {
        showToast("The transaction could not be found.", "error");
        return;
      }
      actionCard = card;
      const collectionAction = this.root.querySelector<HTMLButtonElement>("#action-collection");
      if (collectionAction) {
        collectionAction.hidden = transaction.type === "transfer" || (transaction.type === "expense" && !this.collectionExpensesEnabled);
        collectionAction.querySelector("strong")!.textContent = transaction.collectionId ? "Change collection" : "Add to collection";
        collectionAction.querySelector("small")!.textContent = transaction.collectionId ? `Change or unlink this ${transaction.type}` : `Link this ${transaction.type} to a collection`;
      }
      const flagAction = this.root.querySelector<HTMLButtonElement>("#action-flag");
      if (flagAction) {
        // Transfers are not listed on the report, so there is nothing to footnote.
        flagAction.hidden = transaction.type === "transfer";
        flagAction.querySelector("strong")!.textContent = transaction.flag ? "Edit flag" : "Flag transaction";
        flagAction.querySelector("small")!.textContent = transaction.flag ?? "Explain it in a footnote on the report";
      }
      this.root.querySelector<HTMLElement>("#transaction-actions-title")!.textContent = `Actions for ${transaction.description}`;
      actionsModal.showModal();
    };
    actionsModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => actionsModal.close());
    actionsModal.addEventListener("click", (event) => {
      if (event.target === actionsModal) actionsModal.close();
    });
    this.root.querySelector<HTMLButtonElement>("#action-edit")!.addEventListener("click", () => {
      actionsModal.close();
      if (actionCard) openEditModal(actionCard);
    });
    this.root.querySelector<HTMLButtonElement>("#repeat-last")?.addEventListener("click", () => {
      const source = this.lastRecorded();
      if (source) repeatTransaction(source);
    });
    this.root.querySelector<HTMLButtonElement>("#action-repeat")!.addEventListener("click", () => {
      const source = this.transactions.find((entry) => entry.id === actionCard?.dataset.transactionId);
      actionsModal.close();
      if (source) repeatTransaction(source);
    });
    this.root.querySelector<HTMLButtonElement>("#action-void")!.addEventListener("click", () => {
      actionsModal.close();
      if (actionCard) openVoidModal(actionCard);
    });
    const flagModal = this.root.querySelector<HTMLDialogElement>("#flag-modal")!;
    const flagForm = this.root.querySelector<HTMLFormElement>("#flag-form")!;
    const flagNote = this.root.querySelector<HTMLTextAreaElement>("#flag-note")!;
    const flagRemove = this.root.querySelector<HTMLButtonElement>("#flag-remove")!;
    const flagError = flagForm.querySelector<HTMLElement>(".account-form__error")!;
    let flagging: Transaction | undefined;
    this.root.querySelector<HTMLButtonElement>("#action-flag")?.addEventListener("click", () => {
      actionsModal.close();
      flagging = transactionsById.get(actionCard?.dataset.transactionId ?? "");
      if (!flagging) return;
      flagForm.reset();
      flagNote.value = flagging.flag ?? "";
      flagRemove.hidden = !flagging.flag;
      flagError.hidden = true;
      flagModal.showModal();
      if (!window.matchMedia("(pointer: coarse)").matches) flagNote.focus();
    });
    const saveFlag = async (note: string | null): Promise<void> => {
      const transaction = flagging;
      if (!transaction || !await this.save("set_flag", { transactionId: transaction.id, note }, flagForm, flagModal)) return;
      flagModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(transaction.date);
      showToast(note === null ? "Flag removed." : "Transaction flagged.", "info");
    };
    flagModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => flagModal.close());
    flagModal.addEventListener("click", (event) => {
      if (event.target === flagModal && !this.saving) flagModal.close();
    });
    flagForm.addEventListener("input", () => { flagError.hidden = true; });
    flagForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const note = flagNote.value.trim();
      if (!note) {
        flagError.textContent = "Explain why this is flagged.";
        flagError.hidden = false;
        return;
      }
      void saveFlag(note);
    });
    flagRemove.addEventListener("click", () => void saveFlag(null));
    voidModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => voidModal.close());
    voidModal.addEventListener("click", (event) => {
      if (event.target === voidModal && !this.saving) voidModal.close();
    });
    voidForm.addEventListener("input", () => { voidError.hidden = true; });
    voidForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!this.voidEnabled || !voidingTransaction) {
        voidError.textContent = "Voiding is unavailable. Refresh the ledger and try again.";
        voidError.hidden = false;
        return;
      }
      const reason = voidReason.value.trim();
      if (!reason) {
        voidError.textContent = "Enter a reason for the void.";
        voidError.hidden = false;
        return;
      }
      const transaction = voidingTransaction;
      if (!await this.save("void_transaction", {
        transactionId: transaction.id, reason, expectedAmount: transaction.amount,
        expectedEditCount: voidEditCount(transaction),
      }, voidForm, voidModal)) return;
      voidModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(transaction.date);
      showToast("Transaction voided.", "info");
    });
    editModal.querySelector<HTMLButtonElement>(".edit-modal__close")!.addEventListener("click", () => editModal.close());
    editModal.addEventListener("click", (event) => {
      if (event.target === editModal && !this.saving) {
        editModal.close();
      }
    });
    editForm.addEventListener("input", () => { editError.hidden = true; });
    editForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const transaction = this.transactions.find((item) => item.id === editingTransactionId);
      if (!transaction) {
        editError.textContent = "The transaction could not be found.";
        editError.hidden = false;
        return;
      }
      const result = editTransaction(this.wallets, transaction, editAmount.valueAsNumber, editReason.value);
      if (result.error !== undefined) {
        editError.textContent = result.error;
        editError.hidden = false;
        return;
      }
      if (!await this.save("edit_transaction", {
        transactionId: transaction.id, amount: editAmount.valueAsNumber, reason: editReason.value,
        expectedAmount: transaction.amount,
      }, editForm, editModal)) return;
      editModal.close();
      this.cleanupDashboard?.();
      this.cleanupDashboard = null;
      this.renderDashboard(transaction.date);
      showToast("Transaction updated.", "info");
    });

    // Runs on every frame of a resize, so it looks only at the cards that changed size, and reads every
    // height before writing any class. Toggling between reads would force a layout per card.
    const updateTransactionCardDensity = (changed?: readonly Element[]): void => {
      const cards = ((changed ?? [...list.querySelectorAll(".tx-item")]) as HTMLElement[])
        .filter((card) => resizing.get(card)?.playState !== "running");
      const heights = cards.map((card) => card.offsetHeight);
      cards.forEach((card, index) => card.classList.toggle("is-tall", heights[index] >= 180));
    };
    const cardObserver = "ResizeObserver" in window
      ? new ResizeObserver((entries) => updateTransactionCardDensity(entries.map((entry) => entry.target)))
      : null;
    this.cleanupDashboard = () => {
      cardObserver?.disconnect();
      document.removeEventListener("pointerdown", closeDatePickerOnOutsideClick);
      document.removeEventListener("pointerdown", closeAccountMenuOnOutsideClick);
      document.removeEventListener("visibilitychange", refreshToday);
      window.removeEventListener("focus", refreshToday);
      window.removeEventListener("beforeunload", warnPendingTransaction);
      window.clearTimeout(dayTimer);
      closeAccountMenus();
      walletPopup.close();
      positionPopup.close();
      managePopup.close();
      categoryPopup.close();
      transactionWallet.close();
      transactionDestination.close();
      transactionMember?.close();
    };
    const initializeMonth = (): void => {
      cardObserver?.disconnect();
      const from = dateFrom?.value ?? "";
      const to = dateTo?.value ?? "";
      const rangeActive = Boolean(from || to);
      const rawTerm = activeSearch;
      const searchMonths = rawTerm && !rangeActive ? searchMonthsFor(rawTerm) : [];
      if (rawTerm && !rangeActive && searchMonths.length > 0 && !searchMonths.includes(selectedMonth)) {
        selectedMonth = searchMonths[searchMonths.length - 1];
      }
      pagination.hidden = this.transactions.length === 0 || rangeActive || (positions.length > 0 && selected.size === 0) ||
        (Boolean(rawTerm) && searchMonths.length <= 1);
      renderMonth(rangeActive
        ? rangeDates(from, to, today, transactionDates)
        : monthDates(selectedMonth, today));
      monthHeading.textContent = monthLabel(selectedMonth);
      previousMonth.disabled = rawTerm && !rangeActive
        ? !searchMonths.some((month) => month < selectedMonth)
        : selectedMonth <= firstAvailableMonth(today, transactionDates);
      nextMonth.disabled = rawTerm && !rangeActive
        ? !searchMonths.some((month) => month > selectedMonth)
        : selectedMonth >= currentMonth;
      const collapsed = collapseToggle?.getAttribute("aria-pressed") === "true";
      list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section").forEach((section) => {
        section.open = !collapsed;
      });
      updateTransactionCardDensity();
      list.querySelectorAll<HTMLElement>(".tx-item").forEach((card) => { card.tabIndex = 0; });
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
        if (!this.canWrite) return;
        const card = shell.querySelector<HTMLElement>(".tx-item");
        if (card && transactionsById.get(card.dataset.transactionId ?? "")?.void) return;
        const editAction = shell.querySelector<HTMLButtonElement>('.tx-item__swipe-action[data-action="edit"]');
        const hoverZone = shell.querySelector<HTMLElement>(".tx-item__hover-zone");
        if (!card || !editAction) {
          throw new Error("The transaction drag action is incomplete.");
        }

        editAction.addEventListener("click", () => openActionsModal(card));
        hoverZone?.addEventListener("mouseenter", () => {
          shell.classList.add("is-laptop-hover");
        });
        shell.addEventListener("mouseleave", () => {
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
            !shell.classList.contains("is-expanded") ||
            (event.pointerType === "mouse" && event.button !== 0) ||
            (event.target instanceof Element && event.target.closest("summary, button, a"))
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
            lastSwipeAt = Date.now();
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

          openActionsModal(card);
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
        const copyButton = event.target.closest<HTMLButtonElement>(".tx-item__copy-id");
        if (copyButton) {
          const transactionId = copyButton.closest<HTMLElement>(".tx-item")?.dataset.transactionId;
          if (!transactionId) {
            showToast("The transaction ID could not be found.", "error");
          } else if (!navigator.clipboard?.writeText) {
            showToast("Clipboard access is unavailable. Try a supported browser.", "error");
          } else {
            void navigator.clipboard.writeText(transactionId).then(() => {
              showToast("Transaction ID copied.", "info");
            }).catch((error: unknown) => {
              console.error("Could not copy the transaction ID.", error);
              showToast("Could not copy the transaction ID. Check clipboard permissions and try again.", "error");
            });
          }
          return;
        }
        const receiptButton = event.target.closest<HTMLButtonElement>(".tx-receipt-button");
        if (receiptButton) {
          const transaction = this.transactions.find((entry) => entry.id === receiptButton.dataset.transactionId);
          if (!transaction) {
            showToast("The transaction could not be found.", "error");
          } else if (receiptButton.dataset.receiptAction === "view") {
            receiptButton.disabled = true;
            void receiptViewer.open(transaction, receiptButton.dataset.receiptVersionId)
              .catch(showReceiptError)
              .finally(() => { receiptButton.disabled = false; });
          }
          return;
        }
        const button = event.target.closest<HTMLElement>(".tx-date-add");
        const date = button?.closest<HTMLElement>(".tx-date-section")?.dataset.date;
        if (date) {
          actionDate = date;
          setMenuOpen(true);
          showToast(visiblePositions.length > 0
            ? `Choose a transaction type for ${formatDateLabel(date)}.`
            : "Create an account first to add transactions.", "info");
          (this.root.querySelector<HTMLButtonElement>('.fab-action[data-type]') ??
            this.root.querySelector<HTMLButtonElement>('.fab-action[data-action="account"]'))?.focus();
        }
      }
    });
    const renderMonthKeepingPagination = (): void => {
      const top = pagination.getBoundingClientRect().top;
      initializeMonth();
      const delta = pagination.getBoundingClientRect().top - top;
      const transactionsScroller = pagination.closest<HTMLElement>(".transactions")!;
      const dashboardScroller = pagination.closest<HTMLElement>(".dashboard")!;
      if (transactionsScroller.scrollHeight > transactionsScroller.clientHeight) {
        transactionsScroller.scrollTop += delta;
      } else if (dashboardScroller.scrollHeight > dashboardScroller.clientHeight) {
        dashboardScroller.scrollTop += delta;
      } else {
        window.scrollBy(0, delta);
      }
    };
    previousMonth.addEventListener("click", () => {
      if (activeSearch && !dateFrom?.value && !dateTo?.value) {
        const target = searchMonthsFor(activeSearch)
          .filter((month) => month < selectedMonth)
          .at(-1);
        if (target !== undefined) {
          selectedMonth = target;
          renderMonthKeepingPagination();
        }
        return;
      }
      if (selectedMonth > firstAvailableMonth(today, transactionDates)) {
        selectedMonth -= 1;
        renderMonthKeepingPagination();
      }
    });
    nextMonth.addEventListener("click", () => {
      if (activeSearch && !dateFrom?.value && !dateTo?.value) {
        const target = searchMonthsFor(activeSearch)
          .find((month) => month > selectedMonth);
        if (target !== undefined) {
          selectedMonth = target;
          renderMonthKeepingPagination();
        }
        return;
      }
      if (selectedMonth < currentMonth) {
        selectedMonth += 1;
        renderMonthKeepingPagination();
      }
    });
    let dayTimer: number;
    const refreshToday = (): void => {
      window.clearTimeout(dayTimer);
      const now = new Date();
      const nextToday = lastDay(now);
      const nextMonth = monthIndex(nextToday);
      const nextTodayKey = monthDates(nextMonth, nextToday)[0];
      if (nextTodayKey !== todayKey) {
        const wasCurrentMonth = selectedMonth === currentMonth;
        if (actionDate === todayKey) actionDate = nextTodayKey;
        today = nextToday;
        currentMonth = nextMonth;
        todayKey = nextTodayKey;
        transactionDate.max = todayKey;
        accountOpeningDate.max = todayKey;
        manageOpeningDate.max = todayKey;
        editDate.max = todayKey;
        if (wasCurrentMonth) selectedMonth = currentMonth;
        initializeMonth();
      }
      dayTimer = window.setTimeout(refreshToday, millisecondsUntilLedgerTomorrow(now) + 100);
    };
    document.addEventListener("visibilitychange", refreshToday);
    window.addEventListener("focus", refreshToday);
    initializeMonth();
    if (viewState) {
      syncTypes();
      syncAccounts();
      list.querySelectorAll<HTMLDetailsElement>("details.tx-date-section").forEach((section) => {
        const open = viewState.openDates[section.dataset.date ?? ""];
        if (open !== undefined) section.open = open;
      });
      this.root.querySelector<HTMLElement>(".dashboard")!.scrollTop = viewState.dashboardScroll;
      window.scrollTo(viewState.scrollX, viewState.scrollY);
      if (viewState.focusSelector) {
        this.root.querySelector<HTMLElement>(viewState.focusSelector)?.focus({ preventScroll: true });
        if (viewState.selection && document.activeElement === search) {
          search?.setSelectionRange(...viewState.selection);
        }
      }
    }
    refreshToday();
    queueMicrotask(() => this.sync?.resume());
  }

}

type UploadStage = "saving" | "uploading" | "confirming";

// Shows the current step. The bar fills only for a known upload percentage; other steps sweep.
function setUploadStage(progress: HTMLElement, stage: UploadStage, percent: number | null = null): void {
  const label = progress.querySelector<HTMLElement>(".receipt-upload-progress__label")!;
  const hint = progress.querySelector<HTMLElement>(".receipt-upload-progress__hint")!;
  const measured = stage === "uploading" && percent !== null;
  progress.classList.toggle("is-indeterminate", !measured);
  if (measured) {
    progress.style.setProperty("--receipt-progress", `${percent}%`);
    progress.setAttribute("aria-valuenow", String(percent));
  } else {
    progress.style.removeProperty("--receipt-progress");
    progress.removeAttribute("aria-valuenow");
  }
  label.textContent = stage === "saving" ? "Saving transaction…"
    : stage === "confirming" ? "Confirming with the ledger…"
    : measured ? `Uploading receipt… ${percent}%`
    : "Uploading receipt…";
  hint.textContent = stage === "confirming"
    ? "This can take a few seconds."
    : "Keep this window open until it finishes.";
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

