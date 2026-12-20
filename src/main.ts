import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("The app container is missing.");
}

class LedgerApp {
  private session: Session | null = null;
  private message: string | null = null;

  constructor(
    private readonly root: HTMLDivElement,
    private readonly client: SupabaseClient,
  ) {}

  async start(): Promise<void> {
    this.client.auth.onAuthStateChange((_event, session) => {
      queueMicrotask(() => this.handleSessionChange(session));
    });

    const { data, error } = await this.client.auth.getSession();
    if (error) {
      renderLogin(this.root, this.client, error.message);
      return;
    }

    this.session = data.session;
    this.render();
  }

  private handleSessionChange(session: Session | null): void {
    if (this.session?.user.id === session?.user.id) {
      return;
    }

    this.session = session;
    this.message = null;
    this.render();
  }

  private render(): void {
    if (!this.session) {
      renderLogin(this.root, this.client, this.message);
      return;
    }

    document.documentElement.classList.remove("login-active");
    this.root.innerHTML = `
      <main class="welcome-page">
        <h1>Hello World</h1>
        ${this.message ? `<p class="form-message" role="alert">${escapeHtml(this.message)}</p>` : ""}
        <button class="button button--primary" type="button" data-action="logout">Log out</button>
      </main>
    `;
    this.root.querySelector<HTMLButtonElement>("[data-action='logout']")?.addEventListener(
      "click",
      () => void this.signOut(),
    );
  }

  private async signOut(): Promise<void> {
    try {
      const { error } = await this.client.auth.signOut();
      if (error) {
        this.message = `Could not log out: ${error.message}`;
        this.render();
      }
    } catch (error) {
      this.message =
        error instanceof Error ? `Could not log out: ${error.message}` : "Could not log out.";
      this.render();
    }
  }
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
const hasSupabaseConfig =
  Boolean(supabaseUrl) &&
  Boolean(supabaseAnonKey) &&
  supabaseUrl !== "https://your-project.supabase.co" &&
  supabaseAnonKey !== "your-public-anon-key";

if (!hasSupabaseConfig || !supabaseUrl || !supabaseAnonKey) {
  renderLogin(
    app,
    null,
    "Supabase is not configured. Add the project URL and public anon key to your environment.",
  );
} else {
  const client = createClient(supabaseUrl, supabaseAnonKey);
  void new LedgerApp(app, client).start();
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
          src="https://backgrounds.supply/gradient-lab/embed#s=eyJtIjoiaGFsZnRvbmUiLCJjIjpbIiNmZjc0MDAiLCIjMGYwMTAxIiwiIzQ2MDAwMiIsIiNhMzAwMDUiLCIjNDYwMjAyIiwiI2NlY2NkMyIsIiMwMDAwMDAiLCIjMDAwMDAwIl0sIm8iOltbMC4wNjYsMC4wNzddLFswLjAwMSwtMC4xNThdLFstMC4wNjIsLTAuMDY4XSxbLTAuMDQ0LDAuMDc2XSxbLTAuMDAyLDAuMTk0XSxbMC4wMTEsLTAuMDFdLFswLDBdLFswLDBdXSwibiI6NSwiYiI6MSwiayI6MSwicyI6MSwiZyI6MC4yNSwicCI6eyJ1X2RvdERlbnNpdHkiOjgwLCJ1X2RvdFNjYWxlIjowLjQsInVfem9vbSI6MS40LCJ1X3NwZWVkIjowLjExLCJ1X3dhcnAiOjAuMTksInVfaW52ZXJ0IjowfSwidiI6MiwicGwiOnsicyI6Im9rbGFiIn0sImZ4Ijp7InRtIjoiYWNlcyIsImV4IjowLjIsImd0IjoiZmlsbCIsImdhIjp0cnVlLCJ2ZyI6MSwiZ3IiOjAuNDgsImdjIjowLjk2LCJncyI6MS43NSwidnMiOjAuMiwidmYiOjAuNjcsImR0Ijp0cnVlLCJkbCI6OCwiZGMiOjF9fQ"
          title="Gradient by Backgrounds Supply"
          aria-hidden="true"
          tabindex="-1"
          loading="lazy"
          allow="fullscreen"
        ></iframe>
        <a
          class="login-brand__identity"
          href="https://icpepmmcl.github.io/"
          target="_blank"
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
          <p class="eyebrow eyebrow--light">FINANCE TEAM</p>
          <h1>Financial Ledger</h1>
        </div>
        <footer class="login-brand__footer" aria-label="Social links">
          <a href="https://github.com/icpepmmcl" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="https://www.facebook.com/icpepmmcl" target="_blank" rel="noopener noreferrer">Facebook</a>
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
              Sign in
            </button>
            <p class="form-message" role="status" aria-live="polite">${message ? escapeHtml(message) : ""}</p>
          </form>
        </div>
      </section>
    </main>
  `;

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
    const feedback = form.querySelector<HTMLParagraphElement>(".form-message");
    if (!button || !feedback) {
      throw new Error("The sign-in form is incomplete.");
    }

    button.disabled = true;
    feedback.textContent = "Signing in…";
    try {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        feedback.textContent = error.message;
        button.disabled = false;
        return;
      }
      feedback.textContent = "Signed in. Opening your page…";
    } catch (error) {
      feedback.textContent =
        error instanceof Error ? error.message : "Sign-in failed unexpectedly.";
      button.disabled = false;
    }
  });
}

function asset(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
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
