import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { readSupabaseConfig } from "./supabase-config";
import { formatTransactionAmount, renderTransactionHistory, type Transaction } from "./transaction-history";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("The app container is missing.");
}

document.documentElement.dataset.theme =
  "light";

const GRADIENT_URL =
  "https://backgrounds.supply/gradient-lab/embed#s=eyJtIjoiaGFsZnRvbmUiLCJjIjpbIiNmZjkxMDAiLCIjMDAwMDAwIiwiIzFkMDAwMCIsIiM1NjAyMDIiLCIjOTAwMDAwIiwiI2IxMDAwMCIsIiM3OTAwMDAiLCIjMDAwMDAwIl0sIm8iOltbMC4wNjksMC4wNzhdLFswLjAwMiwtMC4xNThdLFstMC4wNjQsLTAuMDY5XSxbLTAuMDQ2LDAuMDc2XSxbLTAuMDAyLDAuMTk0XSxbMC4wMTIsLTAuMDFdLFswLDBdLFswLDBdXSwibiI6NiwiYiI6MS4wMiwiayI6MS4wMiwicyI6MS4wMiwiZyI6MC4yNSwicCI6eyJ1X2RvdERlbnNpdHkiOjgwLCJ1X2RvdFNjYWxlIjowLjQsInVfem9vbSI6MS40LCJ1X3NwZWVkIjowLjE4LCJ1X3dhcnAiOjAuMjA1LCJ1X2ludmVydCI6MH0sInYiOjIsInBsIjp7InMiOiJva2xhYiIsInQiOlswLDAuMjYsMC4zOTgsMC42ODMsMC43OTMsMV19LCJmeCI6eyJncyI6MS41LCJnciI6MC43NSwiZ3QiOiJmaWxtIiwidmciOjEsInZzIjowLjE0LCJ2ZiI6MC43MiwiZHQiOnRydWUsImRsIjo4LCJkcCI6dHJ1ZSwiZGMiOjJ9fQ";

// Mock data for UI scaffolding (replaced by Supabase later)
const WALLETS = [
  { id: "1", name: "Treasurer Cash", position: "Treasurer", type: "Cash", balance: 12500.00 },
  { id: "2", name: "Treasurer GCash", position: "Treasurer", type: "GCash", balance: 3200.00 },
  { id: "3", name: "Treasurer Secretariat Cash", position: "Treasurer Secretariat", type: "Cash", balance: 0.00 },
  { id: "4", name: "Treasurer Secretariat GCash", position: "Treasurer Secretariat", type: "GCash", balance: 0.00 },
  { id: "5", name: "Auditor Cash", position: "Auditor", type: "Cash", balance: 0.00 },
  { id: "6", name: "Auditor GCash", position: "Auditor", type: "GCash", balance: 0.00 },
];

const TRANSACTIONS: Transaction[] = [
  {
    id: "t1",
    date: "2026-12-20",
    type: "income",
    amount: 5500,
    initialAmount: 5000,
    description: "January membership dues",
    category: "Dues",
    wallet: "Treasurer Cash",
    editHistory: [{ description: "Initial amount updated", amount: 5500 }],
  },
  {
    id: "t2",
    date: "2026-12-21",
    type: "expense",
    amount: 250,
    initialAmount: 250,
    description: "Venue deposit",
    category: "Events",
    wallet: "Treasurer GCash",
    editHistory: [],
  },
  {
    id: "t3",
    date: "2026-12-21",
    type: "transfer",
    amount: 5000,
    initialAmount: 5000,
    description: "Cash float for audit",
    fromWallet: "Treasurer GCash",
    toWallet: "Auditor Cash",
    editHistory: [],
  },
  {
    id: "t4",
    date: "2026-12-22",
    type: "income",
    amount: 1200,
    initialAmount: 1200,
    description: "Workshop registration",
    category: "Events",
    wallet: "Treasurer GCash",
    editHistory: [],
  },
  {
    id: "t5",
    date: "2026-12-22",
    type: "expense",
    amount: 890,
    initialAmount: 890,
    description: "Printing and supplies",
    category: "Supplies",
    wallet: "Treasurer Cash",
    editHistory: [],
  },
];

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

  private renderDashboard(): void {
    document.documentElement.classList.remove("login-active");
    const grandTotal = WALLETS.reduce((sum, w) => sum + w.balance, 0);
    const positions = [...new Set(WALLETS.map((w) => w.position))];
    const transactionsByDate = Object.entries(
      TRANSACTIONS.reduce((acc, transaction) => {
        (acc[transaction.date] = acc[transaction.date] || []).push(transaction);
        return acc;
      }, {} as Record<string, Transaction[]>),
    ).sort(([firstDate], [secondDate]) => secondDate.localeCompare(firstDate));

    this.root.innerHTML = `
      <div class="dashboard">
        <nav class="top-nav">
          <img class="top-nav__logo" src="${asset("assets/logo_cut_red.png")}" alt="ICpEP-MMCL" />
          ${renderSocialLinks("top-nav__social")}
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
            <button class="filter-chip active" type="button" id="select-all" aria-pressed="true">Unselect all</button>
          </div>
          <p class="accounts__hint" id="accounts-hint">Tap an account to see just that one.</p>
          <div class="accounts__grid">
            ${positions
              .map(
                (position) => `
              <button class="account-card" type="button" data-position="${position}" aria-pressed="true">
                <span class="account-card__position">${position}</span>
                <span class="account-card__wallets">
                ${WALLETS.filter((w) => w.position === position)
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
            ${transactionsByDate.map(([date, txs]) => `
              <details class="tx-date-section" data-date="${date}" open>
                <summary class="tx-date-header">
                  <span class="tx-date-title">${formatDateLabel(date)}</span>
                  <div class="tx-date-line"></div>
                  <div class="tx-date-meta">
                    <span class="tx-date-count">${txs.length} item${txs.length === 1 ? '' : 's'}</span>
                    <svg class="tx-date-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                  </div>
                </summary>
                <div class="tx-date-content">
                  ${txs.slice().reverse().map(
                    (t) => `
                    <div class="tx-item-shell">
                      <span class="tx-item__hover-zone" aria-hidden="true"></span>
                      <button
                        class="tx-item__swipe-action"
                        type="button"
                        aria-label="Add edit history for ${t.description}"
                      >Edit</button>
                      <div class="tx-item" role="group" aria-label="${t.description}. Drag left to add edit history" data-transaction-id="${t.id}" data-type="${t.type}" data-positions="${[t.wallet, t.fromWallet, t.toWallet]
                        .filter((name): name is string => Boolean(name))
                        .map((name) => WALLETS.find((w) => w.name === name)?.position ?? "")
                        .filter(Boolean)
                        .filter((position, index, all) => all.indexOf(position) === index)
                        .join("|")}">
                        <span class="tx-item__drag-hint" aria-hidden="true">
                          <svg viewBox="0 0 16 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 4v16M11 4v16"/></svg>
                        </span>
                        <div class="tx-item__top">
                          <div class="tx-item__main">
                            ${t.category ? `<span class="tx-item__category">${t.category}</span>` : ""}
                            <p class="tx-item__desc">${t.description}</p>
                          </div>
                          <div class="tx-item__details">
                            <p class="tx-item__amount ${t.type}">${formatTransactionAmount(t.type, t.amount)}</p>
                            <p class="tx-item__wallet">${t.type === "transfer"
                              ? `from ${t.fromWallet} to ${t.toWallet}`
                              : `${t.type === "income" ? "to" : "from"} ${t.wallet}`}</p>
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
            `).join("")}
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
      </div>
    `;

    const fabMenu = this.root.querySelector<HTMLElement>("#fab-menu");
    const fab = this.root.querySelector<HTMLButtonElement>("#fab");
    const setMenuOpen = (open: boolean): void => {
      fabMenu?.classList.toggle("is-open", open);
      fab?.setAttribute("aria-expanded", String(open));
      fab?.setAttribute("aria-label", open ? "Close actions menu" : "Open actions menu");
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
    this.root.querySelectorAll<HTMLElement>(".fab-action").forEach((action) => {
      action.addEventListener("click", () => {
        setMenuOpen(false);
        const message =
          action.dataset.action === "account"
            ? "Add account form coming soon."
            : "Add transaction form coming soon.";
        showToast(message, "info");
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
    const list = this.root.querySelector<HTMLUListElement>("#tx-list")!;
    const empty = this.root.querySelector<HTMLElement>("#tx-empty")!;
    const emptyTitle = empty.querySelector<HTMLElement>(".empty-state__title")!;
    const emptyHint = empty.querySelector<HTMLElement>(".empty-state__hint")!;
    const clearBtn = empty.querySelector<HTMLButtonElement>(".empty-state__action")!;
    let activeTypes = new Set<string>(); // empty means All
    let selected = new Set(positions);

    // One place decides what shows, so search and filter work together.
    const applyFilters = (): void => {
      const rawTerm = (search?.value ?? "").trim();
      const term = rawTerm.toLocaleLowerCase();
      const sections = list.querySelectorAll<HTMLDetailsElement>(".tx-date-section");
      let totalVisible = 0;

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
          if (show) {
            sectionVisible += 1;
            totalVisible += 1;
            if (wasHidden) {
              entering.push(item);
            }
          }
        });
        section.style.display = sectionVisible > 0 ? "" : "none";
        if (section.open) {
          animateTransactionItems(entering);
        }
      });

      empty.hidden = totalVisible > 0;
      if (totalVisible > 0) {
        return;
      }

      const items = list.querySelectorAll<HTMLElement>(".tx-item");
      const hasAny = items.length > 0;
      clearBtn.hidden = !hasAny && selected.size > 0;
      clearBtn.textContent = selected.size === 0 ? "Select all accounts" : "Reset filters";
      if (selected.size === 0) {
        emptyTitle.textContent = "No accounts selected";
        emptyHint.textContent = "Pick an account above to see its transactions.";
      } else if (!hasAny) {
        emptyTitle.textContent = "No transactions yet";
        emptyHint.textContent = "Tap the + button to add your first one.";
      } else if (rawTerm) {
        emptyTitle.textContent = "No matching transactions";
        emptyHint.textContent = `Nothing matches “${rawTerm}”. Try a different search or filter.`;
      } else if (activeTypes.size > 0) {
        emptyTitle.textContent = `No ${[...activeTypes].join(" or ")} transactions`;
        emptyHint.textContent = "Try another filter, or add one with the + button.";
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

      applyFilters();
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

  applyFilters();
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


 search?.addEventListener("input", applyFilters);
    dateToggle?.addEventListener("click", () => {
      if (!datePicker) return;
      const open = datePicker.hidden;
      datePicker.hidden = !open;
      dateToggle.setAttribute("aria-expanded", String(open));
    });
    dateFrom?.addEventListener("change", applyFilters);
    dateTo?.addEventListener("change", applyFilters);
    dateClear?.addEventListener("click", () => {
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
      applyFilters();
      dateFrom?.focus();
    });
    collapseToggle?.addEventListener("click", () => {
      const collapsed = collapseToggle.getAttribute("aria-pressed") !== "true";
      collapseToggle.setAttribute("aria-pressed", String(collapsed));
      collapseToggle.textContent = collapsed ? "Expand all" : "Collapse all";
      list.querySelectorAll<HTMLDetailsElement>(".tx-date-section").forEach((section) => {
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
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
      selected = new Set(positions);
      activeTypes = new Set();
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
    updateTransactionCardDensity();
    if ("ResizeObserver" in window) {
      const cardObserver = new ResizeObserver(updateTransactionCardDensity);
      list.querySelectorAll<HTMLElement>(".tx-item").forEach((card) => cardObserver.observe(card));
    }

    list.querySelectorAll<HTMLDetailsElement>(".tx-date-section").forEach((section) => {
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
    list.addEventListener("animationend", (event) => {
      const item = event.target;
      if (item instanceof HTMLElement && item.classList.contains("tx-item--entering")) {
        item.classList.remove("tx-item--entering");
        item.style.removeProperty("--tx-stagger");
      }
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

    syncTypes();
  }

    private async signOut(): Promise<void> {
    // Forget the session first, so the page doesn't jump to login before the fade
    this.session = null;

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

function getToastRegion(): HTMLDivElement {
  let region = document.querySelector<HTMLDivElement>("#toast-region");
  if (!region) {
    region = document.createElement("div");
    region.id = "toast-region";
    region.className = "toast-region";
    document.body.append(region);
  }
  return region;
}

// Errors stay until the person closes them. Other toasts close on their own,
// after longer for longer text, and pause while hovered or focused.
function showToast(message: string, type: ToastType = "info"): void {
  const region = getToastRegion();
  const alreadyShown = [...region.querySelectorAll<HTMLElement>(".toast")].some(
    (toast) => toast.dataset.message === message,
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