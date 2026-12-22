import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { renderLogin, renderSignInGate } from "./auth-views";
import { Dashboard } from "./dashboard";
import { transitionWithLoader } from "./loading";

export class LedgerApp {
  private session: Session | null = null;
  private message: string | null = null;
  private view: "signin" | "login" | "dashboard" = "signin";
  private dashboard: Dashboard | null = null;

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

    this.dashboard ??= new Dashboard(this.root, () => this.signOut());
    this.dashboard.render();
  }

  private async signOut(): Promise<void> {
    // Forget the session first, so the page doesn't jump to login before the fade
    this.session = null;
    this.dashboard?.destroy();
    this.dashboard = null;

    try {
      const { error } = await this.client.auth.signOut();
      if (error) {
        this.message = "Could not log out.";
      }
    } catch {
      this.message = "Could not log out.";
    }

    await transitionWithLoader(() => this.setView("login"));
  }
}

