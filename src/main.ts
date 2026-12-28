import { createClient } from "@supabase/supabase-js";
import { renderLogin, renderSignInGate } from "./auth-views";
import { LedgerApp } from "./ledger-app";
import { receiptUploadFetch } from "./ledger-api";
import { Dashboard } from "./dashboard";
import { startSite, transitionWithLoader } from "./loading";
import { startPageScrollbar } from "./page-scrollbar";
import { toPublicLedger } from "./public-ledger-data";
import { isMockEnvironment, MockLedger, mockCatalog } from "./mock-ledger";
import { withDemoRecords } from "./mock-demo";
import { addMockTransactions, drawReceipt } from "./mock-random";
import { readSupabaseConfig } from "./supabase-config";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("The app container is missing.");
}

document.documentElement.dataset.theme = "light";
startPageScrollbar();

async function initApp(): Promise<void> {
  if (!app) {
    throw new Error("The app container is missing.");
  }

  if (isMockEnvironment(import.meta.env.DEV, location.hostname)) {
    const ledger = new MockLedger(withDemoRecords);
    const root = app;
    const showLogin = (): void => {
      renderLogin(root, null, null, async () => {
        const snapshot = await ledger.load();
        const dashboard = new Dashboard(root, async () => {
          dashboard.destroy();
          await transitionWithLoader(showLogin);
        }, mockCatalog, ledger, snapshot, async () => ({ othersSignedOut: true }), true,
          () => addMockTransactions(ledger, drawReceipt));
        await transitionWithLoader(() => dashboard.render());
      });
    };
    renderSignInGate(root, null, showLogin, async () => toPublicLedger(await ledger.load()));
    return;
  }

  const supabaseConfig = readSupabaseConfig(
    import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_SUPABASE_ANON_KEY,
  );
  if (!supabaseConfig) {
    renderSignInGate(
      app,
      "Supabase is not configured. Add the project URL and public anon key to your environment.",
    );
    return;
  }

  const client = createClient(supabaseConfig.url, supabaseConfig.publicKey, {
    global: { fetch: receiptUploadFetch },
  });
  await new LedgerApp(app, client).start();
}

if (document.readyState === "complete") {
  void startSite(initApp);
} else {
  window.addEventListener("load", () => void startSite(initApp));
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