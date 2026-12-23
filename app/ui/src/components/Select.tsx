import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { LIST_KEYS } from "./select/keys";
import { LOCALE } from "../i18n";

export interface Option<T extends string = string> {
  value: T;
  label: string;
  /** Pictogramme décoratif (emblème de rang, par exemple). */
  icon?: ReactNode;
  disabled?: boolean;
}

interface Props<T extends string> {
  value: T;
  options: readonly Option<T>[];
  onChange(value: T): void;
  /** Nom accessible de la liste. */
  label: string;
  id?: string;
  className?: string;
  disabled?: boolean;
}

/** Liste déroulante dessinée : le focus reste sur le bouton, l'option active est désignée. */
export default function Select<T extends string>({ value, options, onChange, label, id, className, disabled }: Props<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const chosen = options.find((o) => o.value === value);
  const optionId = (i: number) => `${listId}-${i}`;

  const show = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const choose = (i: number) => {
    setOpen(false);
    const picked = options[i];
    if (picked && !picked.disabled && picked.value !== value) onChange(picked.value);
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    if (!open) {
      if (LIST_KEYS.open.includes(key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (key === LIST_KEYS.tab) return setOpen(false);
    const last = options.length - 1;
    const move = LIST_KEYS.step[key];
    if (move !== undefined) setActive((i) => Math.min(last, Math.max(0, i + move)));
    else if (key === LIST_KEYS.first) setActive(0);
    else if (key === LIST_KEYS.last) setActive(last);
    else if (LIST_KEYS.choose.includes(key)) choose(active);
    else if (key === LIST_KEYS.close) {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key.length === 1) {
      const wanted = e.key.toLocaleLowerCase(LOCALE);
      const from = options.findIndex((o, i) => i > active && o.label.toLocaleLowerCase(LOCALE).startsWith(wanted));
      const found = from >= 0 ? from : options.findIndex((o) => o.label.toLocaleLowerCase(LOCALE).startsWith(wanted));
      if (found >= 0) setActive(found);
    } else return;
    e.preventDefault();
  };

  return (
    <div className={className ? `sel ${className}` : "sel"} ref={root}>
      <button
        type="button"
        id={id}
        className="sel-button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        data-value={value}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        {chosen?.icon && <span className="sel-icon" aria-hidden="true">{chosen.icon}</span>}
        <span className="sel-text">{chosen?.label ?? ""}</span>
        <span className="sel-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul className="sel-list" role="listbox" id={listId} aria-label={label} ref={list}>
          {options.map((o, i) => (
            <li
              key={o.value}
              id={optionId(i)}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              data-value={o.value}
              className={i === active ? "active" : undefined}
              onPointerMove={() => setActive(i)}
              onClick={() => choose(i)}
            >
              {o.icon && <span className="sel-icon" aria-hidden="true">{o.icon}</span>}
              <span className="sel-text">{o.label}</span>
              <span className="sel-check" aria-hidden="true" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
