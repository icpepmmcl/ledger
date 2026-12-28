// Darkens the screen while something slow is being made, and says how far along it is.
export function showProgress(title: string): { detail: (text: string) => void; close: () => void } {
  const overlay = document.createElement("dialog");
  overlay.className = "progress-overlay";
  overlay.setAttribute("aria-label", title);
  overlay.innerHTML = `<span class="progress-overlay__spinner" aria-hidden="true"></span>
    <div role="status"><p class="progress-overlay__title"></p><p class="progress-overlay__detail">This can take a moment.</p></div>`;
  overlay.querySelector(".progress-overlay__title")!.textContent = title;
  // Escape would only hide the message while the work carries on.
  overlay.addEventListener("cancel", (event) => event.preventDefault());
  document.body.append(overlay);
  overlay.showModal();
  return {
    detail: (text) => { overlay.querySelector(".progress-overlay__detail")!.textContent = text; },
    close: () => {
      overlay.close();
      overlay.remove();
    },
  };
}
