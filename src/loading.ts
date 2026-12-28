import { formatAmount } from "./money";
import { asset } from "./shared-ui";

// Gives every digit the same width
export function tabular(text: string): string {
  return text.replace(/\d/g, '<span class="digit">$&</span>');
}

function money(value: number, target: number): string {
  // Whether centavos show depends on the final amount, so the width does not jump while counting.
  const amount = Math.round(target * 100) % 100 === 0
    ? formatAmount(Math.round(value))
    : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

export function prefersReducedMotion(): boolean {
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

// On first load and on reload
export async function startSite(initApp: () => Promise<void>): Promise<void> {
  const loader = document.getElementById("loading-screen");
  const isRefresh = performance.getEntriesByType("navigation").some((e) => (e as PerformanceNavigationTiming).type === "reload");
  let firstVisit = !isRefresh;
  try {
    firstVisit &&= sessionStorage.getItem(LOADER_KEY) === null;
    sessionStorage.setItem(LOADER_KEY, "true");
  } catch {
    // Browsers that block site storage still get the page, with the longer first-visit loader.
  }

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
export async function transitionWithLoader(renderAction: () => void): Promise<void> {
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

