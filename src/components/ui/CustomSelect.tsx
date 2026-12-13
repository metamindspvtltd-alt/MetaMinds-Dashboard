import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export interface CustomSelectOption {
  value: string;
  label: string;
  hint?: string;
  badge?: string;
  icon?: ReactNode;
}

export interface CustomSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
}

/**
 * Accessible, brand-consistent dropdown selector with smooth animation, viewport flip, checkmarks, and optional search.
 */
export function CustomSelect({
  id,
  value,
  onChange,
  options,
  placeholder = "Choose option",
  disabled = false,
  required = false,
  searchable,
  searchPlaceholder = "Search options...",
  ariaLabel,
  ariaLabelledBy,
  className = "",
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const isSearchable = searchable ?? options.length > 6;
  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.hint || "").toLowerCase().includes(q) ||
        (opt.badge || "").toLowerCase().includes(q),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(-1);
      return;
    }

    if (rootRef.current) {
      const rect = rootRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUpward(spaceBelow < 240 && rect.top > 260);
    }

    const idx = filteredOptions.findIndex((o) => o.value === value);
    setActiveIndex(idx >= 0 ? idx : 0);

    if (isSearchable) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }

    function handleOutside(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open, isSearchable, value]);

  function selectValue(nextValue: string) {
    onChange(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (disabled) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (filteredOptions.length ? (prev + 1) % filteredOptions.length : -1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        filteredOptions.length ? (prev <= 0 ? filteredOptions.length - 1 : prev - 1) : -1,
      );
    } else if (event.key === "Enter" && activeIndex >= 0 && filteredOptions[activeIndex]) {
      event.preventDefault();
      selectValue(filteredOptions[activeIndex].value);
    }
  }

  return (
    <div
      ref={rootRef}
      className={`mm-select-wrap ${open ? "is-open" : ""} ${openUpward ? "is-up" : ""} ${disabled ? "is-disabled" : ""} ${className}`}
      onKeyDown={handleKeyDown}
    >
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          className="mm-select-native-proxy"
          value={value}
          required
          onChange={() => {}}
        />
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={`mm-select-trigger ${!selectedOption ? "is-placeholder" : ""}`}
        onClick={() => !disabled && setOpen((prev) => !prev)}
      >
        <span className="mm-select-value-row">
          {selectedOption?.icon && <span className="mm-select-opt-icon">{selectedOption.icon}</span>}
          <span className="mm-select-text">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.badge && (
            <span className="mm-select-badge">{selectedOption.badge}</span>
          )}
        </span>
        <ChevronDown size={15} className="mm-select-chevron" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="mm-select-popover"
          aria-label={ariaLabel || placeholder}
        >
          {isSearchable && (
            <div className="mm-select-search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
              />
            </div>
          )}
          <div className="mm-select-options">
            {filteredOptions.length ? (
              filteredOptions.map((option, idx) => {
                const isSelected = option.value === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`mm-select-option ${isSelected ? "is-selected" : ""} ${isActive ? "is-highlighted" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectValue(option.value)}
                  >
                    <span className="mm-select-option-main">
                      {option.icon && <span className="mm-select-opt-icon">{option.icon}</span>}
                      <span className="mm-select-option-copy">
                        <strong>{option.label}</strong>
                        {option.hint && <small>{option.hint}</small>}
                      </span>
                    </span>
                    <span className="mm-select-option-end">
                      {option.badge && <span className="mm-select-badge">{option.badge}</span>}
                      {isSelected && <Check size={15} className="mm-select-check" aria-hidden="true" />}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="mm-select-empty">No matching options</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
