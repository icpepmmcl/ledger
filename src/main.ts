import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { readSupabaseConfig } from "./supabase-config";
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

const supabaseConfig = readSupabaseConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);

if (!supabaseConfig) {
  renderLogin(
    app,
    null,
    "Supabase is not configured. Add the project URL and public anon key to your environment.",
  );
} else {
  const client = createClient(supabaseConfig.url, supabaseConfig.publicKey);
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
        ${renderSocialLinks("mobile-login-footer login-brand__footer")}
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
