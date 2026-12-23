import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { renderLogin, renderSignInGate } from "./auth-views";
import { loadCatalog } from "./catalog";
import { Dashboard } from "./dashboard";
import { transitionWithLoader } from "./loading";
import { showToast } from "./notifications";

export class LedgerApp {
  private session: Session | null = null;
  private message: string | null = null;
  private view: "signin" | "login" | "dashboard" = "signin";
  private dashboard: Dashboard | null = null;
  private catalogRequest = 0;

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
    this.catalogRequest += 1;
    this.dashboard?.destroy();
    this.dashboard = null;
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
    this.dashboard?.destroy();
    if (this.view === "signin") {
      renderSignInGate(this.root, null, () => this.setView("login"));
      return;
    }

    if (this.view === "login") {
      renderLogin(this.root, this.client, this.message);
      return;
    }

    if (this.dashboard) {
      this.dashboard.render();
    } else {
      void this.loadDashboard();
    }
  }

  private async loadDashboard(): Promise<void> {
    const request = ++this.catalogRequest;
    document.documentElement.classList.remove("login-active");
    this.root.innerHTML = `<main class="catalog-state"><div class="catalog-state__card"><p role="status">Loading wallets and officer positions…</p></div></main>`;
    try {
      const catalog = await loadCatalog(this.client);
      if (request !== this.catalogRequest || !this.session || this.view !== "dashboard") return;
      this.dashboard = new Dashboard(this.root, () => this.signOut(), catalog);
      this.dashboard.render();
    } catch (error) {
      if (request !== this.catalogRequest || !this.session || this.view !== "dashboard") return;
      console.error("Could not load the ledger catalogs.", error);
      this.root.innerHTML = `
        <main class="catalog-state">
          <div class="catalog-state__card">
            <h1>Oops! Couldn’t load the ledger.</h1>
            <p role="alert">Something went wrong. Please try again.</p>
            <div class="catalog-state__actions">
              <button class="button button--primary" id="catalog-retry" type="button">Try again</button>
              <button class="button catalog-state__logout" id="catalog-logout" type="button">Log out</button>
            </div>
            <details class="catalog-state__developer">
              <summary>
                Are you a developer?
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
              </summary>
              <p>The wallet and officer position lists could not be loaded from the database. Check the connection, migration, and access policies, then try again.</p>
            </details>
          </div>
        </main>`;
      this.root.querySelector<HTMLButtonElement>("#catalog-retry")!.addEventListener("click", () => void this.loadDashboard());
      this.root.querySelector<HTMLButtonElement>("#catalog-logout")!.addEventListener("click", () => void this.signOut());
    }
  }

  private async signOut(): Promise<void> {
    try {
      const { error } = await this.client.auth.signOut();
      if (error) {
        showToast("Could not log out. Check your connection and try again.", "error");
        return;
      }
      this.handleSessionChange(null);
    } catch {
      showToast("Could not log out. Check your connection and try again.", "error");
    }
  }
}

