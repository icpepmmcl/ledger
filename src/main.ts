import { createClient } from "@supabase/supabase-js";
import { renderSignInGate } from "./auth-views";
import { LedgerApp } from "./ledger-app";
import { Dashboard } from "./dashboard";
import { startSite } from "./loading";
import { isMockEnvironment, MockLedger, mockCatalog } from "./mock-ledger";
import { readSupabaseConfig } from "./supabase-config";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("The app container is missing.");
}

document.documentElement.dataset.theme = "light";

async function initApp(): Promise<void> {
  if (!app) {
    throw new Error("The app container is missing.");
  }

  if (isMockEnvironment(import.meta.env.DEV, location.hostname)) {
    const ledger = new MockLedger();
    const dashboard = new Dashboard(app, async () => {
      if (window.confirm("Reset the mock ledger? All temporary changes will be lost.")) location.reload();
    }, mockCatalog, ledger, await ledger.load(), true);
    dashboard.render();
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

  const client = createClient(supabaseConfig.url, supabaseConfig.publicKey);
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