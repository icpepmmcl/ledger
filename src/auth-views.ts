import type { SupabaseClient } from "@supabase/supabase-js";
import { escapeHtml } from "./accounts";
import { transitionWithLoader } from "./loading";
import { formatAmount } from "./money";
import { dismissErrorToasts, showToast } from "./notifications";
import { renderPublicActivity } from "./public-ledger";
import type { PublicLedger } from "./public-ledger-data";
import { asset, GRADIENT_URL, renderSiteFooter, renderSiteHeader, renderSocialLinks } from "./shared-ui";
import { signInErrorMessage, signInWithUsername } from "./username-auth";

export function renderSignInGate(
  root: HTMLDivElement,
  message: string | null = null,
  onSignIn: (() => void) | null = null,
  loadPublic: (() => Promise<PublicLedger>) | null = null,
): void {
  root.innerHTML = `
    <div class="public-ledger">
      ${renderSiteHeader()}
      <main class="signin-gate">
        <div class="signin-gate__content public-card">
          <video class="public-banner" src="${GRADIENT_URL}" aria-hidden="true" autoplay muted loop playsinline></video>
          <p class="signin-gate__officer"><span class="signin-gate__question">Are you an officer?</span> <button class="signin-gate__link" type="button" id="signin-btn" ${onSignIn ? "" : "disabled"}>Sign in</button></p>
        </div>
      </main>
      ${renderSiteFooter()}
    </div>
  `;

  if (message) {
    showToast(message, "error");
  }

  const btn = root.querySelector<HTMLButtonElement>("#signin-btn");
  btn?.addEventListener("click", async () => {
    await transitionWithLoader(() => onSignIn?.());
  });

  if (loadPublic) void showPublicLedger(root.querySelector<HTMLElement>(".public-card")!, loadPublic);
}

async function showPublicLedger(card: HTMLElement, load: () => Promise<PublicLedger>): Promise<void> {
  try {
    const data = await load();
    const { wallets } = data;
    if (!card.isConnected) return;
    const total = wallets.reduce((sum, wallet) => sum + Math.round(wallet.balance * 100), 0) / 100;
    card.insertAdjacentHTML("beforeend", `
      <div class="grand-total-card">
        <div class="grand-total-card__content">
          <div class="grand-total__label">Grand Total</div>
          <p class="grand-total__amount">₱${formatAmount(total)}</p>
        </div>
      </div>
      <div class="accounts__grid">
        ${wallets.map((wallet) => `
          <div class="account-card" aria-pressed="true">
            <span class="account-card__wallets">
              <span class="account-card__wallet">
                <span class="account-card__name">${escapeHtml(wallet.type)}</span>
                <span class="account-card__balance">₱${formatAmount(wallet.balance)}</span>
              </span>
            </span>
          </div>`).join("")}
      </div>
      <div class="public-activity"></div>
      <p class="public-contact">Need a receipt? <a href="https://www.facebook.com/icpepmmcl" target="_blank" rel="noopener noreferrer">Contact us</a></p>
    `);
    renderPublicActivity(card.querySelector<HTMLElement>(".public-activity")!, data);
  } catch (error) {
    console.error("Could not load the public ledger.", error);
    if (!card.isConnected) return;
    card.insertAdjacentHTML("beforeend", `
      <div class="empty-state public-error" role="alert">
        <p class="empty-state__title">Could not load the ledger</p>
        <p class="empty-state__hint">Check your connection and try again.</p>
        <button class="button button--primary empty-state__action" type="button">Try again</button>
      </div>`);
    const notice = card.querySelector<HTMLElement>(".public-error")!;
    const retry = notice.querySelector<HTMLButtonElement>("button")!;
    retry.addEventListener("click", async () => {
      retry.disabled = true;
      retry.textContent = "Loading…";
      await showPublicLedger(card, load);
      notice.remove();
    });
  }
}

export function renderLogin(
  root: HTMLDivElement,
  client: SupabaseClient | null,
  message: string | null,
  onMockSignIn?: () => Promise<void>,
): void {
  const canSignIn = client !== null || onMockSignIn !== undefined;
  root.innerHTML = `
    <main class="login-layout">
      <section class="login-brand" aria-label="ICpEP-MMCL Ledger">
        <video
          class="login-brand__background"
          src="${GRADIENT_URL}"
          aria-hidden="true"
          autoplay
          muted
          loop
          playsinline
        ></video>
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
          ${onMockSignIn ? '<p>Mock sign-in: enter any username and password. Do not use real credentials.</p>' : ""}
          <form id="login-form" class="login-form">
            <label for="username">Username</label>
            <input id="username" name="username" type="text" autocomplete="${onMockSignIn ? "off" : "username"}" required ${canSignIn ? "" : "disabled"} />
            <label for="password">Password</label>
            <input id="password" name="password" type="password" autocomplete="${onMockSignIn ? "off" : "current-password"}" required ${canSignIn ? "" : "disabled"} />
            <button class="button button--primary button--wide" type="submit" ${canSignIn ? "" : "disabled"}>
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
  if (!form || !canSignIn) {
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const username = String(formData.get("username") ?? "");
    const password = String(formData.get("password") ?? "");
    const button = form.querySelector<HTMLButtonElement>("button[type='submit']");
    if (!button) {
      throw new Error("The sign-in form is incomplete.");
    }

    dismissErrorToasts();
    setSubmitting(button, true);
    if (onMockSignIn) {
      try {
        await onMockSignIn();
      } catch (error) {
        console.error("Could not load the mock ledger.", error);
        showToast("Could not load the mock ledger. Please try again.", "error");
        setSubmitting(button, false);
      }
      return;
    }
    if (!client) {
      throw new Error("The sign-in client is missing.");
    }
    try {
      const { error } = await signInWithUsername(client.auth, username, password);
      if (error) {
        showToast(signInErrorMessage(error.status), "error");
        setSubmitting(button, false);
      }
      // On success the session change switches to the dashboard, so the
      // button simply stays in its loading state until then.
    } catch {
      showToast("Could not sign in. Check your connection and try again.", "error");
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

