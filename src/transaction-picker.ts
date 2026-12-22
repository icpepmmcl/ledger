import { escapeHtml } from "./accounts";

export function renderTransactionPicker(id: string, label: string, options: { value: string; label: string }[]): string {
  return `
    <div class="account-position" id="${id}-picker">
      <button class="account-position__toggle" id="${id}" type="button" role="combobox"
        aria-labelledby="${id}-label ${id}-value" aria-controls="${id}-list"
        aria-haspopup="listbox" aria-expanded="false" aria-required="true">
        <span id="${id}-value">${escapeHtml(label)}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="account-position__list" id="${id}-list" role="listbox" aria-labelledby="${id}-label" hidden>
        ${options.map((option, index) => `<div class="account-position__option" id="${id}-option-${index}" role="option" aria-selected="false" data-value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</div>`).join("")}
      </div>
    </div>`;
}

export function setupTransactionPicker(root: HTMLElement, id: string, placeholder: string, onChange?: () => void): {
  value: () => string;
  setValue: (value: string) => void;
  exclude: (value: string) => void;
  filter: (predicate: (value: string) => boolean) => void;
  close: () => void;
  focus: () => void;
} {
  const picker = root.querySelector<HTMLElement>(`#${id}-picker`)!;
  const button = root.querySelector<HTMLButtonElement>(`#${id}`)!;
  const value = root.querySelector<HTMLElement>(`#${id}-value`)!;
  const list = root.querySelector<HTMLElement>(`#${id}-list`)!;
  const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const visibleOptions = (): HTMLElement[] => options.filter((option) => !option.hidden);
  let selected = "";
  let active = 0;
  let search = "";
  let lastKeyTime = 0;
  let excluded = "";
  let filterOption: (value: string) => boolean = () => true;
  const updateOptions = (): void => {
    options.forEach((option) => {
      option.hidden = option.dataset.value === excluded || !filterOption(option.dataset.value ?? "");
    });
    if (selected && options.find((option) => option.dataset.value === selected)?.hidden) setValue("");
    close();
  };
  const setActive = (index: number): void => {
    const visible = visibleOptions();
    if (visible.length === 0) return;
    active = Math.max(0, Math.min(index, visible.length - 1));
    options.forEach((option) => option.classList.toggle("is-active", option === visible[active]));
    button.setAttribute("aria-activedescendant", visible[active].id);
    visible[active].scrollIntoView({ block: "nearest" });
  };
  const close = (): void => {
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
  };
  const open = (): void => {
    const visible = visibleOptions();
    if (!visible.length) return;
    list.hidden = false;
    button.setAttribute("aria-expanded", "true");
    setActive(Math.max(0, visible.findIndex((option) => option.dataset.value === selected)));
  };
  const setValue = (next: string): void => {
    selected = next;
    const option = options.find((item) => item.dataset.value === next);
    value.textContent = option?.textContent ?? placeholder;
    options.forEach((item) => item.setAttribute("aria-selected", String(item === option)));
    button.removeAttribute("aria-invalid");
    close();
  };
  const choose = (index: number): void => {
    const option = visibleOptions()[index];
    if (!option) return;
    setValue(option.dataset.value ?? "");
    onChange?.();
    button.dispatchEvent(new Event("input", { bubbles: true }));
    button.focus();
  };
  button.addEventListener("click", () => list.hidden ? open() : close());
  button.addEventListener("keydown", (event) => {
    if (event.key === "Tab") close();
    else if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) {
        open();
        if (!selected && event.key === "ArrowUp") setActive(visibleOptions().length - 1);
      } else setActive(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (!list.hidden && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setActive(event.key === "Home" ? 0 : visibleOptions().length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (list.hidden) open();
      else choose(active);
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      search = (now - lastKeyTime > 700 ? "" : search) + event.key.toLocaleLowerCase();
      lastKeyTime = now;
      const index = visibleOptions().findIndex((option) => option.textContent?.toLocaleLowerCase().startsWith(search));
      if (index >= 0) {
        if (list.hidden) open();
        setActive(index);
      }
    }
  });
  list.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest<HTMLElement>("[role=option]");
    if (option) choose(visibleOptions().indexOf(option));
  });
  root.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Node && !picker.contains(event.target)) close();
  });
  const exclude = (value: string): void => {
    excluded = value;
    updateOptions();
  };
  const filter = (predicate: (value: string) => boolean): void => {
    filterOption = predicate;
    updateOptions();
  };
  return { value: () => selected, setValue, exclude, filter, close, focus: () => button.focus() };
}

