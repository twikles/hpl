import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { LIST_KEYS } from "./select/keys";
import { t } from "../i18n";
import { fold } from "./tierlist/format";
import { leaving, usePresence } from "../ui/presence";

/** Hauteur maximale de la liste (.sel-list) et marge gardée autour d'elle. */
const LIST_MAX = 320;
const GAP = 8;

/** Ouvre vers le haut quand la place manque dessous, sans dépasser la zone qui défile. */
function place(button: HTMLElement, list: HTMLElement, count: number) {
  if (document.documentElement.dataset.motion === "paused") return;
  let zone = button.parentElement;
  while (zone && !/auto|scroll/.test(getComputedStyle(zone).overflowY)) zone = zone.parentElement;
  const bounds = zone?.getBoundingClientRect();
  const at = button.getBoundingClientRect();
  const below = Math.min(window.innerHeight, bounds?.bottom ?? Infinity) - at.bottom - GAP;
  const above = at.top - Math.max(0, bounds?.top ?? 0) - GAP;
  const wanted = Math.min(LIST_MAX, list.scrollHeight || count * 32 + 10);
  const up = wanted > below && above > below;
  const room = up ? above : below;
  list.dataset.side = up ? "top" : "bottom";
  list.style.maxHeight = room < LIST_MAX ? `${Math.max(64, room)}px` : "";
}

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
  /** Longue liste : ouverte, on y tape un nom. */
  search?: boolean;
}

/** Laps entre deux lettres d'un même mot tapé sur une liste sans recherche. */
const TYPING_MS = 600;

/** Liste déroulante dessinée : le focus reste sur le bouton, l'option active est désignée. */
export default function Select<T extends string>({ value, options: every, onChange, label, id, className, disabled, search = false }: Props<T>) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const needle = fold(query.trim());
  const options = needle ? every.filter((o) => fold(o.label).includes(needle)) : every;
  const typed = useRef({ text: "", at: 0 });
  // Le champ de recherche prend la place du bouton : fermé, le focus lui revient.
  const refocus = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const { shown, closing } = usePresence(open || null);
  useLayoutEffect(() => {
    const face = root.current?.querySelector<HTMLElement>(".sel-button");
    if (open && face && list.current) place(face, list.current, options.length);
    if (!open && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
    // La place se mesure à l'ouverture seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const chosen = every.find((o) => o.value === value);
  const optionId = (i: number) => `${listId}-${i}`;

  const show = () => {
    setQuery("");
    setActive(Math.max(0, every.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = () => {
    refocus.current = search;
    setOpen(false);
  };
  const choose = (i: number) => {
    // Rien ne correspond à la recherche : la liste reste ouverte.
    if (options.length === 0) return;
    close();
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
    // Dans le champ, l'espace, Début et Fin servent à la saisie.
    if (search && (e.key === " " || key === LIST_KEYS.first || key === LIST_KEYS.last)) return;
    if (move !== undefined) setActive((i) => Math.min(last, Math.max(0, i + move)));
    else if (key === LIST_KEYS.first) setActive(0);
    else if (key === LIST_KEYS.last) setActive(last);
    else if (LIST_KEYS.choose.includes(key)) choose(active);
    else if (key === LIST_KEYS.close) {
      e.stopPropagation();
      close();
    } else if (search) return;
    else if (e.key.length === 1) {
      const now = Date.now();
      const { text, at } = typed.current;
      const word = now - at < TYPING_MS ? text + fold(e.key) : fold(e.key);
      typed.current = { text: word, at: now };
      // La même lettre répétée passe au suivant ; un mot cherche son début.
      const same = [...word].every((c) => c === word[0]);
      const wanted = same ? word[0]! : word;
      const begins = (o: Option<T>) => fold(o.label).startsWith(wanted);
      const from = options.findIndex((o, i) => (same ? i > active : i >= active) && begins(o));
      const found = from >= 0 ? from : options.findIndex(begins);
      if (found >= 0) setActive(found);
    } else return;
    e.preventDefault();
  };

  return (
    <div className={className ? `sel ${className}` : "sel"} ref={root}>
      {search && open ? (
        <input
          type="text"
          className="sel-button sel-search"
          role="combobox"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={options.length > 0 ? optionId(active) : undefined}
          placeholder={chosen?.label}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      ) : (
      <button
        type="button"
        ref={button}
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
      )}
      {shown && (
        <ul
          className={closing ? "sel-list ui-closing" : "sel-list"}
          // En sortie, elle n'est plus qu'un dessin : ni rôle ni nom à côté de son bouton.
          role={closing ? undefined : "listbox"}
          aria-label={closing ? undefined : label}
          aria-hidden={closing || undefined}
          id={listId}
          ref={list}
          {...leaving(closing)}
        >
          {options.length === 0 && (
            <li role="option" aria-selected={false} aria-disabled="true">
              {t("select.none")}
            </li>
          )}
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
