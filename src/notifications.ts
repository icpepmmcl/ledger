// ===== Toasts =====
type ToastType = "error" | "info";

function getToastRegion(container: HTMLElement = document.body): HTMLDivElement {
  let region = container === document.body
    ? document.querySelector<HTMLDivElement>("#toast-region")
    : container.querySelector<HTMLDivElement>(".toast-region");
  if (!region) {
    region = document.createElement("div");
    region.className = "toast-region";
    if (container === document.body) {
      region.id = "toast-region";
      container.append(region);
    } else {
      region.classList.add("toast-region--dialog");
      if (typeof region.showPopover === "function") {
        region.setAttribute("popover", "manual");
      }
      container.prepend(region);
      if (region.hasAttribute("popover")) {
        region.showPopover();
      }
    }
  }
  return region;
}

// Errors stay until the person closes them. Other toasts close on their own,
// after longer for longer text, and pause while hovered or focused.
export function showToast(message: string, type: ToastType = "info", container?: HTMLElement): void {
  const region = getToastRegion(container);
  const alreadyShown = [...region.querySelectorAll<HTMLElement>(".toast")].some(
    (toast) => toast.dataset.message === message && !toast.dataset.dismissing,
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
    if (toast.dataset.dismissing) return;
    toast.dataset.dismissing = "true";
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

export function dismissErrorToasts(): void {
  document
    .querySelectorAll<HTMLElement>(".toast--error")
    .forEach((toast) => toast.dispatchEvent(new Event("toast:dismiss")));
}

export function dismissToast(message: string): void {
  document.querySelectorAll<HTMLElement>(".toast").forEach((toast) => {
    if (toast.dataset.message === message) toast.dispatchEvent(new Event("toast:dismiss"));
  });
}

