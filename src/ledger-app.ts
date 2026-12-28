import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { renderLogin, renderSignInGate } from "./auth-views";
import { changePassword } from "./change-password";
import { loadCatalog } from "./catalog";
import { Dashboard } from "./dashboard";
import { LedgerRequestError, SupabaseLedger } from "./ledger-api";
import { transitionWithLoader } from "./loading";
import { parsePublicLedger, type PublicLedger } from "./public-ledger-data";
import { showToast } from "./notifications";

export class LedgerApp {
  private session: Session | null = null;
  private message: string | null = null;
  private view: "signin" | "login" | "dashboard" = "signin";
  private dashboard: Dashboard | null = null;
  private catalogRequest = 0;
  private readonly ledger: SupabaseLedger;

  constructor(
    private readonly root: HTMLDivElement,
    private readonly client: SupabaseClient,
  ) {
    this.ledger = new SupabaseLedger(client);
  }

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
      renderSignInGate(this.root, null, () => this.setView("login"), () => this.loadPublicLedger());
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

  private async loadPublicLedger(): Promise<PublicLedger> {
    const { data, error } = await this.client.rpc("public_ledger").abortSignal(AbortSignal.timeout(15_000));
    if (error) throw error;
    return parsePublicLedger(data);
  }

  private async loadDashboard(): Promise<void> {
    const request = ++this.catalogRequest;
    this.root.innerHTML = `<main class="catalog-state"><div class="catalog-state__card"><p role="status">Loading the ledger…</p></div></main>`;
    try {
      const [catalog, snapshot] = await Promise.all([loadCatalog(this.client), this.ledger.load()]);
      if (request !== this.catalogRequest || !this.session || this.view !== "dashboard") return;
      this.dashboard = new Dashboard(this.root, () => this.signOut(), catalog, this.ledger, snapshot,
        (current, next) => changePassword(this.client.auth, this.session!.user.email!, current, next));
      this.dashboard.render();
    } catch (error) {
      if (request !== this.catalogRequest || !this.session || this.view !== "dashboard") return;
      console.error("Could not load the ledger catalogs.", error);
      this.root.innerHTML = `
        <main class="catalog-state">
          <div class="catalog-state__card">
            <h1>Oops! Couldn’t load the ledger.</h1>
            <p role="alert"></p>
            <div class="catalog-state__actions">
              <button class="button button--primary" id="catalog-retry" type="button">Try again</button>
              <button class="button catalog-state__logout" id="catalog-logout" type="button">Log out</button>
            </div>
            <details class="catalog-state__developer">
              <summary>
                Are you a developer?
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
              </summary>
              <p>The ledger or catalogs could not be loaded. Check the connection, backend setup, and access policies, then try again.</p>
            </details>
          </div>
        </main>`;
      this.root.querySelector<HTMLElement>('[role="alert"]')!.textContent =
        error instanceof LedgerRequestError ? error.message : "Something went wrong. Please try again.";
      this.root.querySelector<HTMLButtonElement>("#catalog-retry")!.addEventListener("click", () => void this.loadDashboard());
      this.root.querySelector<HTMLButtonElement>("#catalog-logout")!.addEventListener("click", () => void this.signOut());
      // Try again by itself once the connection returns, if this error page is still showing.
      const retry = this.root.querySelector("#catalog-retry")!;
      window.addEventListener("online", () => { if (retry.isConnected) void this.loadDashboard(); }, { once: true });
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

