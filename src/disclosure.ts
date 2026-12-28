import { prefersReducedMotion } from "./loading";

const running = new WeakMap<HTMLDetailsElement, Animation>();

export function setDisclosure(details: HTMLDetailsElement, open: boolean): void {
  setDisclosures([details], open);
}

// Changes many sections at once. Every start height is read before anything is written, and
// every end height is read after all the writes, so the page lays out twice in total rather
// than twice per section. Collapse all used to interleave the two and stutter on phones.
export function setDisclosures(sections: readonly HTMLDetailsElement[], open: boolean): void {
  const reduced = prefersReducedMotion();
  const starts = sections.map((details) => (reduced ? 0 : details.offsetHeight));

  const animated: { details: HTMLDetailsElement; from: number }[] = [];
  sections.forEach((details, index) => {
    running.get(details)?.cancel();
    running.delete(details);
    delete details.dataset.closing;
    if (reduced || !starts[index]) {
      details.open = open;
      return;
    }
    if (open) details.open = true;
    else if (!details.open) return;
    else details.dataset.closing = "";
    animated.push({ details, from: starts[index] });
  });

  const ends = animated.map(({ details }) => {
    if (open) return details.offsetHeight;
    const summary = details.querySelector<HTMLElement>(":scope > summary")!;
    return summary.offsetHeight + details.offsetHeight - details.clientHeight;
  });

  animated.forEach(({ details, from }, index) => {
    const to = ends[index];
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
  });
}

// A press on something that does its own job, or on a menu or dialog, is not a press on empty space.
export function isEmptySpace(target: EventTarget | null): boolean {
  return target instanceof Element
    && !target.closest("a, button, input, select, textarea, label, summary, dialog, [role='menu'], [role='listbox'], .tx-date-picker, .fab-menu")
    // Letting go after selecting text also counts as a click.
    && !window.getSelection()?.toString();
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
