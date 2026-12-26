import { useRef, useState, type KeyboardEvent } from "react";
import { motion } from "motion/react";
import { useAccounts } from "../account";
import Icon, { type IconName } from "../components/Icon";
import { t, type TKey } from "../i18n";
import type { RiotId } from "../generated/RiotId";
import { SECTIONS, TABS, tabLabel, type Tab } from "../tabs";
import { useDismiss } from "../ui/dismiss";
import { leaving, usePresence } from "../ui/presence";

/** Les écrans du quotidien, toujours visibles ; les autres sont dans « Plus ». */
const MAIN: readonly { id: Tab; label: TKey }[] = [
  { id: "home", label: "scene.home" },
  { id: "selection", label: "tab.selection" },
  { id: "tierlist", label: "scene.tierlist" },
  { id: "history", label: "tab.history" },
  { id: "collection", label: "tab.collection" },
];

interface Props {
  tab: Tab;
  onTab(t: Tab): void;
  onProfile(id: RiotId): void;
  onLens(id: RiotId): void;
  /** Une sélection des champions est en cours : son onglet n'existe qu'à ce moment. */
  selecting?: boolean;
  /** Le profil affiché est le mien. */
  onMyProfile?: boolean;
}

export default function Nav({ tab, onTab, onProfile, onLens, selecting = false, onMyProfile = false }: Props) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const pop = usePresence(open);
  const me = useAccounts()?.active.riotId;
  useDismiss(open, [toggle, menu], () => setOpen(false));

  const def = TABS.find((d) => d.id === tab);
  const current = def && "parent" in def ? def.parent : tab;
  const shown = TABS.find((d) => d.id === current);
  const others = TABS.filter((d) => !("hidden" in d && d.hidden) && !MAIN.some((m) => m.id === d.id));
  const inMore = others.some((d) => d.id === current) || current === "profile";
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  /** Flèches gauche et droite : d'un onglet à l'autre, « Plus » compris. */
  const along = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".kn-tab")];
    const from = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (!step || from < 0) return;
    e.preventDefault();
    tabs[(from + step + tabs.length) % tabs.length]!.focus();
  };
  const move = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length]?.focus();
  };
  const mark = <motion.i className="kn-mark" layoutId="nav-mark" transition={{ type: "spring", stiffness: 520, damping: 44 }} />;
  const row = (id: string, icon: IconName, label: string, run: () => void, on: boolean, full?: string) => (
    <button key={id} type="button" aria-label={full} aria-current={on ? "page" : undefined} onClick={pick(run)}>
      <Icon name={icon} size={17} />
      {label}
    </button>
  );

  const mine = me
    ? [
        row("me", "player", t("scene.myProfile"), () => onProfile(me), onMyProfile, `${t("scene.myProfile")} : ${me.gameName}#${me.tagLine}`),
        row("lens", "eye", t("scene.lens"), () => onLens(me), false),
      ]
    : [];
  const groups = SECTIONS.map((s) => ({
    ...s,
    rows: [...(s.id === "players" ? mine : []), ...others.filter((d) => d.section === s.id).map((d) => row(d.id, d.icon, tabLabel(d.labelKey), () => onTab(d.id), current === d.id))],
  })).filter((g) => g.rows.length > 0);

  return (
    <nav className="kn" aria-label={t("nav.label")} onKeyDown={along}>
      {MAIN.filter((m) => selecting || m.id !== "selection").map((m) => (
        <button key={m.id} type="button" className="kn-tab" aria-current={current === m.id ? "page" : undefined} onClick={() => onTab(m.id)}>
          {m.id === "selection" && <Icon name="swords" size={15} />}
          {t(m.label)}
          {current === m.id && mark}
        </button>
      ))}
      <div className="kn-more">
        <button ref={toggle} type="button" className="kn-tab" aria-expanded={open} aria-current={inMore ? "page" : undefined} onClick={() => setOpen(!open)}>
          {onMyProfile ? t("scene.myProfile") : inMore && shown ? tabLabel(shown.labelKey) : t("scene.more")}
          <Icon name="chevronDown" size={13} />
          {inMore && mark}
        </button>
        {pop.shown && (
          <div ref={menu} className={pop.closing ? "kn-menu ui-closing" : "kn-menu"} onKeyDown={move} {...leaving(pop.closing)}>
            {groups.map(({ id, labelKey, rows }) => (
              <div key={id} role="group" aria-labelledby={`nav-${id}`}>
                <span id={`nav-${id}`} className="kn-group">
                  {t(labelKey)}
                </span>
                {rows}
              </div>
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}
