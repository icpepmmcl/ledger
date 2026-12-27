import { escapeHtml } from "./accounts";

export function createPickerPopup(list: HTMLElement, anchor: HTMLElement, options?: { minWidth: number; align: "end" }): { open: () => void; close: () => void } {
  const supportsPopover = typeof list.showPopover === "function";
  if (supportsPopover) list.setAttribute("popover", "manual");
  else if (options) {
    list.style.position = "fixed";
    list.style.right = "auto";
  }
  const position = (): void => {
    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const left = viewport?.offsetLeft ?? 0;
    const height = viewport?.height ?? window.innerHeight;
    const width = viewport?.width ?? window.innerWidth;
    const gap = 6;
    const below = Math.max(0, top + height - rect.bottom - gap);
    const above = Math.max(0, rect.top - top - gap);
    const desired = Math.min(list.scrollHeight, 240);
    const placeAbove = below < desired && above > below;
    const available = placeAbove ? above : below;
    const popupWidth = Math.min(Math.max(rect.width, options?.minWidth ?? 0), width);
    const desiredLeft = options?.align === "end" ? rect.right - popupWidth : rect.left;
    list.style.width = `${popupWidth}px`;
    list.style.left = `${Math.max(left, Math.min(desiredLeft, left + width - popupWidth))}px`;
    list.style.maxHeight = `${Math.min(240, available)}px`;
    list.style.top = `${placeAbove ? rect.top - gap - Math.min(desired, available) : rect.bottom + gap}px`;
    if (options) list.style.transformOrigin = placeAbove ? "bottom right" : "top right";
  };
  const open = (): void => {
    list.hidden = false;
    if (!supportsPopover && !options) return;
    if (supportsPopover && !list.matches(":popover-open")) list.showPopover();
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
  };
  const close = (): void => {
    if (supportsPopover && list.matches(":popover-open")) list.hidePopover();
    list.hidden = true;
    window.removeEventListener("scroll", position, true);
    window.removeEventListener("resize", position);
    window.visualViewport?.removeEventListener("resize", position);
    window.visualViewport?.removeEventListener("scroll", position);
  };
  return { open, close };
}

export function renderTransactionPicker(id: string, label: string, options: { value: string; label: string }[], required = true): string {
  return `
    <div class="account-position" id="${id}-picker">
      <button class="account-position__toggle" id="${id}" type="button" role="combobox"
        aria-labelledby="${id}-label ${id}-value" aria-controls="${id}-list"
        aria-haspopup="listbox" aria-expanded="false" aria-required="${required}">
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
  const popup = createPickerPopup(list, button);
  const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const visibleOptions = (): HTMLElement[] => options.filter((option) => !option.hidden);
  let selected = "";
  let active = 0;
  let search = "";
  let lastKeyTime = 0;
  let excluded: string | null = null;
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
    popup.close();
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
  };
  const open = (): void => {
    const visible = visibleOptions();
    if (!visible.length) return;
    popup.open();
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


export function renderSearchPicker(id: string, placeholder: string): string {
  return `
    <div class="account-position" id="${id}-picker">
      <input id="${id}" type="text" role="combobox" aria-autocomplete="list" aria-controls="${id}-list"
        aria-expanded="false" autocomplete="off" maxlength="100" placeholder="${escapeHtml(placeholder)}" />
      <div class="account-position__list" id="${id}-list" role="listbox" aria-labelledby="${id}-label" hidden></div>
    </div>`;
}

/** A type-to-filter picker. value() only yields listed values; text() is what is typed, for new entries. */
export function setupSearchPicker(root: HTMLElement, id: string): {
  value: () => string;
  text: () => string;
  setValue: (value: string) => void;
  setOptions: (options: { value: string; label: string }[]) => void;
  close: () => void;
  focus: () => void;
} {
  const picker = root.querySelector<HTMLElement>(`#${id}-picker`)!;
  const input = root.querySelector<HTMLInputElement>(`#${id}`)!;
  const list = root.querySelector<HTMLElement>(`#${id}-list`)!;
  const popup = createPickerPopup(list, input);
  let options: HTMLElement[] = [];
  let selected = "";
  let active = -1;
  const visibleOptions = (): HTMLElement[] => options.filter((option) => !option.hidden);
  const setActive = (index: number): void => {
    const visible = visibleOptions();
    active = visible.length ? Math.max(0, Math.min(index, visible.length - 1)) : -1;
    options.forEach((option) => option.classList.toggle("is-active", option === visible[active]));
    if (active < 0) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    input.setAttribute("aria-activedescendant", visible[active].id);
    visible[active].scrollIntoView({ block: "nearest" });
  };
  const close = (): void => {
    popup.close();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };
  const select = (option: HTMLElement | undefined): void => {
    selected = option?.dataset.value ?? "";
    options.forEach((item) => item.setAttribute("aria-selected", String(item === option)));
    if (option) input.value = option.textContent ?? "";
  };
  const filter = (term: string): void => {
    const query = term.trim().toLocaleLowerCase();
    options.forEach((option) => {
      option.hidden = !(option.textContent ?? "").toLocaleLowerCase().includes(query);
    });
    if (!visibleOptions().length) {
      close();
      return;
    }
    popup.open();
    input.setAttribute("aria-expanded", "true");
    setActive(Math.max(0, visibleOptions().findIndex((option) => option.dataset.value === selected)));
  };
  const choose = (option: HTMLElement): void => {
    select(option);
    close();
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  input.addEventListener("focus", () => filter(selected ? "" : input.value));
  input.addEventListener("click", () => {
    if (list.hidden) filter(selected ? "" : input.value);
  });
  input.addEventListener("input", () => {
    select(undefined);
    filter(input.value);
  });
  input.addEventListener("blur", () => {
    const typed = input.value.trim().toLocaleLowerCase();
    if (!selected && typed) select(options.find((option) => option.textContent?.toLocaleLowerCase() === typed));
    close();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) filter(selected ? "" : input.value);
      else setActive(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter" && !list.hidden && active >= 0) {
      event.preventDefault();
      choose(visibleOptions()[active]);
    }
  });
  list.addEventListener("pointerdown", (event) => event.preventDefault());
  list.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const option = event.target.closest<HTMLElement>("[role=option]");
    if (option) choose(option);
  });
  root.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Node && !picker.contains(event.target)) close();
  });
  const setValue = (value: string): void => {
    input.value = "";
    select(options.find((option) => option.dataset.value === value));
    close();
  };
  const setOptions = (next: { value: string; label: string }[]): void => {
    list.innerHTML = next.map((option, index) => `<div class="account-position__option" id="${id}-option-${index}" role="option" aria-selected="false" data-value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</div>`).join("");
    options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
    setValue("");
  };
  return { value: () => selected, text: () => input.value.trim(), setValue, setOptions, close, focus: () => input.focus() };
}
