import React, { useCallback, useRef } from "react";
import { ChevronDown } from "lucide-react";
import { closeAppSelectMenu, openAppSelectMenu, type AppSelectOption } from "../utils/selectMenu";

export type SelectMenuOption = AppSelectOption;

export interface SelectMenuProps {
  value: string;
  options: SelectMenuOption[];
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  title?: string;
  placeholder?: string;
  align?: "start" | "end";
  prefer?: "up" | "down";
  menuClassName?: string;
}

/**
 * App-wide custom select trigger. Opens the shared floating listbox menu,
 * avoiding OS-native select popups in every window and plugin surface.
 */
export const SelectMenu = React.forwardRef<HTMLButtonElement, SelectMenuProps>(({
  value,
  options,
  onChange,
  className,
  disabled = false,
  ariaLabel,
  title,
  placeholder,
  align = "start",
  prefer = "down",
  menuClassName,
}, forwardedRef) => {
  const localRef = useRef<HTMLButtonElement | null>(null);
  const setRef = useCallback((node: HTMLButtonElement | null) => {
    localRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }, [forwardedRef]);

  const selected = options.find((option) => option.value === value);
  const label = selected?.label ?? placeholder ?? "";

  return (
    <button
      ref={setRef}
      type="button"
      className={`app-select-trigger${className ? ` ${className}` : ""}`}
      disabled={disabled}
      aria-haspopup="listbox"
      aria-expanded="false"
      aria-label={ariaLabel}
      title={title ?? (selected?.label || undefined)}
      onClick={() => {
        const anchor = localRef.current;
        if (!anchor || disabled) return;
        openAppSelectMenu({
          anchor,
          options,
          value,
          onSelect: onChange,
          align,
          prefer,
          menuClassName,
          ariaLabel,
        });
      }}
    >
      <span className="app-select-value">{label}</span>
      <ChevronDown className="app-select-chevron" aria-hidden="true" />
    </button>
  );
});

SelectMenu.displayName = "SelectMenu";

export { closeAppSelectMenu };
