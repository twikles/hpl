import { tip } from "../../ui/Tips";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { count, initials, nameOr } from "../../format";
import type { Ability } from "../../generated/Ability";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { runeTitle } from "../../profile-format";
import Arrow from "../build/Arrow";
import GameIcon from "../GameIcon";
import Pic from "../Pic";

const GAP = 8;
const EDGE = 4;

/** Objet avec sa bulle (nom, prix, `note`, description) au survol et au clavier. */
export function ItemIcon({ id, catalog, note }: { id: number; catalog: Catalog | null; note?: string }) {
  const [open, setOpen] = useState(false);
  const tip = useId();
  const name = nameOr(catalog?.itemNames, id);
  const gold = catalog?.itemGold?.[id];
  const text = catalog?.itemTexts?.[id];
  const parts = (catalog?.itemFrom?.[id] ?? []).map((part) => nameOr(catalog?.itemNames, part));
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  // La bulle vit hors des panneaux (qui la couperaient) : placée au-dessus de l'objet, dessous faute de place.
  useLayoutEffect(() => {
    const box = bubble.current;
    if (!open || !box || !anchor.current) return;
    const at = anchor.current.getBoundingClientRect();
    const { width, height } = box.getBoundingClientRect();
    const above = at.top - GAP - height;
    box.style.top = `${above >= EDGE ? above : at.bottom + GAP}px`;
    box.style.left = `${Math.max(EDGE, Math.min(at.left, window.innerWidth - width - EDGE))}px`;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]);
  return (
    <span ref={anchor} className="cp-item" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={name} aria-describedby={open ? tip : undefined} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
        <GameIcon src={catalog?.itemIcons?.[id]} fallback={initials(name)} />
      </button>
      {open && createPortal(
        <span ref={bubble} className="cp-tip" role="tooltip" id={tip}>
          <strong>{name}</strong>
          {gold !== undefined && <span className="cp-gold">{t("champpage.gold", { n: count(gold) })}</span>}
          {note && <span>{note}</span>}
          {text && <span className="cp-tip-text">{text}</span>}
          {parts.length > 0 && <span className="cp-tip-text">{t("champpage.recipe", { parts: parts.join(" + ") })}</span>}
        </span>,
        document.body,
      )}
    </span>
  );
}

/** Suite d'objets ; `arrows` les sépare par des flèches (ordre d'achat). */
export function Items({ ids, catalog, arrows = false }: { ids: readonly number[]; catalog: Catalog | null; arrows?: boolean }) {
  return (
    <span className={arrows ? "cp-items path" : "cp-items"}>
      {ids.map((id, i) => (
        <span key={`${id}-${i}`} className="cp-step">
          {arrows && i > 0 && <Arrow />}
          <ItemIcon id={id} catalog={catalog} />
        </span>
      ))}
    </span>
  );
}

export function Spells({ ids, catalog }: { ids: readonly number[]; catalog: Catalog | null }) {
  return (
    <span className="cp-items">
      {ids.map((id, i) => (
        <span key={`${id}-${i}`} className="cp-spell" {...tip(nameOr(catalog?.spellNames, id))}>
          <GameIcon src={catalog?.spellIcons?.[id]} fallback={initials(nameOr(catalog?.spellNames, id))} />
          <span className="sr-only">{nameOr(catalog?.spellNames, id)}</span>
        </span>
      ))}
    </span>
  );
}

export function Rune({ id, catalog, on }: { id: number; catalog: Catalog | null; on: boolean }) {
  const name = nameOr(catalog?.runeNames, id);
  return (
    <span className={on ? "cp-rune on" : "cp-rune"} {...tip(runeTitle(catalog, id, name))} role="img" aria-label={on ? t("champpage.runeTaken", { name }) : name}>
      <GameIcon src={catalog?.runeIcons?.[id]} fallback={initials(name)} />
    </span>
  );
}

/** Ordre à monter : icône et lettre de chaque compétence, séparées par des flèches. */
export function SkillOrder({ order, kit, label }: { order: readonly string[]; kit: readonly Ability[]; label: string }) {
  return (
    <ol className="fx-skills" aria-label={label}>
      {order.map((key, i) => {
        const ability = kit.find((a) => a.key === key);
        return (
          <li key={key}>
            {i > 0 && <Arrow />}
            <span className="fx-ability" {...tip(ability?.name)}>
              <Pic src={ability?.image} />
              <strong>{key}</strong>
              {ability && <span className="sr-only">{ability.name}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
