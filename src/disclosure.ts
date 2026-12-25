import { prefersReducedMotion } from "./loading";

const running = new WeakMap<HTMLDetailsElement, Animation>();

export function setDisclosure(details: HTMLDetailsElement, open: boolean): void {
  const from = details.offsetHeight;
  running.get(details)?.cancel();
  running.delete(details);
  delete details.dataset.closing;
  if (prefersReducedMotion() || !from) {
    details.open = open;
    return;
  }
  if (open) details.open = true;
  else if (!details.open) return;
  else details.dataset.closing = "";
  const summary = details.querySelector<HTMLElement>(":scope > summary")!;
  const to = open ? details.offsetHeight : summary.offsetHeight + details.offsetHeight - details.clientHeight;
  const animation = details.animate(
    [{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }],
    // A closing section holds its last frame until it is really closed, so it cannot flash open.
    { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: open ? "none" : "forwards" },
  );
  running.set(details, animation);
  animation.onfinish = () => {
    running.delete(details);
    if (open) return;
    details.open = false;
    delete details.dataset.closing;
    animation.cancel();
  };
}

export function animateDisclosures(container: HTMLElement): void {
  container.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const details = event.target.closest("summary")?.parentElement;
    if (!(details instanceof HTMLDetailsElement)) return;
    event.preventDefault();
    setDisclosure(details, !details.open || "closing" in details.dataset);
  });
}
