export interface AppSelectOption {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export interface OpenAppSelectOptions {
  anchor: HTMLElement;
  options: AppSelectOption[];
  value?: string;
  onSelect: (value: string) => void;
  align?: "start" | "end";
  prefer?: "up" | "down";
  menuClassName?: string;
  ariaLabel?: string;
}

interface ActiveMenu {
  anchor: HTMLElement;
  close: () => void;
}

let activeMenu: ActiveMenu | null = null;

export function closeAppSelectMenu(): void {
  if (!activeMenu) return;
  const current = activeMenu;
  activeMenu = null;
  try {
    current.close();
  } catch {
    // The anchor or menu may already have been removed by a React unmount.
  }
}

function isDisabled(option: AppSelectOption): boolean {
  return Boolean(option.disabled);
}

export function openAppSelectMenu(request: OpenAppSelectOptions): void {
  const { anchor, options, value, onSelect } = request;
  if (!anchor || !anchor.isConnected || options.length === 0) return;
  if (activeMenu && activeMenu.anchor === anchor) {
    closeAppSelectMenu();
    return;
  }
  closeAppSelectMenu();

  const menu = document.createElement("div");
  menu.className = `app-select-menu${request.menuClassName ? ` ${request.menuClassName}` : ""}`;
  menu.setAttribute("role", "listbox");
  if (request.ariaLabel) menu.setAttribute("aria-label", request.ariaLabel);

  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `app-select-option${option.value === value ? " selected" : ""}`;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", option.value === value ? "true" : "false");
    button.dataset.value = option.value;
    if (isDisabled(option)) button.disabled = true;
    const text = document.createElement("span");
    text.className = "app-select-option-text";
    const label = document.createElement("span");
    label.className = "app-select-option-label";
    label.textContent = option.label;
    text.append(label);
    if (option.hint) {
      const hint = document.createElement("span");
      hint.className = "app-select-option-hint";
      hint.textContent = option.hint;
      text.append(hint);
    }
    const check = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    check.setAttribute("viewBox", "0 0 16 16");
    check.setAttribute("aria-hidden", "true");
    check.setAttribute("class", "app-select-check");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "m3.5 8.5 3 3 6-7");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    check.append(path);
    button.append(text, check);
    menu.append(button);
  }
  document.body.appendChild(menu);

  const position = () => {
    if (!anchor.isConnected) {
      closeAppSelectMenu();
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const margin = 8;
    let left = request.align === "end" ? rect.right - menuRect.width : rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));
    const fitsAbove = rect.top - menuRect.height - 6 >= margin;
    const fitsBelow = rect.bottom + menuRect.height + 6 <= window.innerHeight - margin;
    let top: number;
    if (request.prefer === "down" && fitsBelow) top = rect.bottom + 6;
    else if (fitsAbove) top = rect.top - menuRect.height - 6;
    else if (fitsBelow) top = rect.bottom + 6;
    else top = Math.max(margin, Math.min(rect.bottom + 6, window.innerHeight - menuRect.height - margin));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  };
  position();
  anchor.setAttribute("aria-expanded", "true");

  const enabledOptions = () => Array.from(menu.querySelectorAll<HTMLButtonElement>(".app-select-option:not(:disabled)"));
  const focusOption = (button: HTMLButtonElement | undefined) => {
    if (!button) return;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "nearest" });
  };

  const onPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (menu.contains(target) || anchor.contains(target)) return;
    closeAppSelectMenu();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAppSelectMenu();
      anchor.focus();
      return;
    }
    if (event.key === "Tab") {
      closeAppSelectMenu();
      return;
    }
    const enabled = enabledOptions();
    if (enabled.length === 0) return;
    const currentIndex = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex = currentIndex < 0
        ? (step > 0 ? 0 : enabled.length - 1)
        : (currentIndex + step + enabled.length) % enabled.length;
      focusOption(enabled[nextIndex]);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusOption(enabled[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      focusOption(enabled[enabled.length - 1]);
    }
  };
  const onViewportChange = (event: Event) => {
    const target = event.target;
    if (target instanceof Node && menu.contains(target)) return;
    closeAppSelectMenu();
  };
  const onMenuClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>(".app-select-option");
    if (!button || button.disabled) return;
    const next = button.dataset.value ?? "";
    closeAppSelectMenu();
    onSelect(next);
  };

  menu.addEventListener("click", onMenuClick);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("scroll", onViewportChange, true);

  activeMenu = {
    anchor,
    close() {
      menu.remove();
      anchor.setAttribute("aria-expanded", "false");
      menu.removeEventListener("click", onMenuClick);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    },
  };

  const selected = menu.querySelector<HTMLButtonElement>(".app-select-option.selected:not(:disabled)")
    ?? enabledOptions()[0];
  window.requestAnimationFrame(() => {
    if (activeMenu && activeMenu.anchor === anchor && !menu.matches(":hover")) focusOption(selected);
  });
}
