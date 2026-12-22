import { Fragment, useRef, useState, type KeyboardEvent } from "react";
import { t } from "../../i18n";
import type { Catalog } from "../../generated/Catalog";
import type { RiotId } from "../../generated/RiotId";
import { useAccounts } from "../../account";
import AccountCard from "./AccountCard";
import Icon from "../Icon";
import { NAV_KEY_STEP } from "./keys";
import { SECTIONS, TABS, tabLabel, type Tab } from "../../tabs";

interface Props {
  tab: Tab;
  onTab(t: Tab): void;
  catalog?: Catalog | null;
  /** Ouvre le profil du compte rappelé sous le tableau de bord. */
  onProfile?(id: RiotId): void;
  /** Une sélection des champions est en cours. */
  selecting?: boolean;
}

const parentOf = (id: Tab): string | undefined => {
  const def = TABS.find((d) => d.id === id);
  return def && "parent" in def ? def.parent : undefined;
};

/** Menu latéral généré depuis le registre : une ligne dans `TABS` = une entrée. */
export default function Sidebar({ tab, onTab, catalog = null, onProfile, selecting = false }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const me = useAccounts()?.active.riotId;
  const groups = SECTIONS.map((s) => ({ ...s, tabs: TABS.filter((def) => def.section === s.id && !("hidden" in def && def.hidden)) })).filter(
    (g) => g.tabs.length > 0,
  );

  const onKeyDown = (e: KeyboardEvent) => {
    const step = NAV_KEY_STEP[e.key];
    if (step === undefined) return;
    const items = Array.from(nav.current?.querySelectorAll<HTMLButtonElement>("button.nav-item") ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (items.length === 0) return;
    e.preventDefault();
    const next = at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length;
    items[next].focus();
  };

  return (
    <nav
      ref={nav}
      className={collapsed ? "sidebar collapsed" : "sidebar"}
      aria-label={t("nav.label")}
      onKeyDown={onKeyDown}
    >
      {groups.map((g) => (
        <div key={g.id} className="nav-section" role="group" aria-label={t(g.labelKey)}>
          <div className="nav-title">{t(g.labelKey)}</div>
          {g.tabs.map((def) => (
            <Fragment key={def.id}>
            <button
              type="button"
              className="nav-item"
              aria-current={tab === def.id || parentOf(tab) === def.id ? "page" : undefined}
              aria-label={tabLabel(def.labelKey)}
              title={tabLabel(def.labelKey)}
              onClick={() => onTab(def.id)}
            >
              <span className="nav-icon" aria-hidden="true">
                <Icon name={def.icon} />
              </span>
              <span className="nav-label">{tabLabel(def.labelKey)}</span>
              {selecting && def.id === "selection" && <span className="nav-live" role="img" aria-label={t("nav.selecting")} />}
            </button>
            {/* Rappel du compte affiché par le tableau de bord. */}
            {def.id === "home" && me && (
              <button
                type="button"
                className="nav-sub"
                aria-label={t("nav.openProfile", { name: `${me.gameName}#${me.tagLine}` })}
                onClick={() => onProfile?.(me)}
              >
                {me.gameName} <small>#{me.tagLine}</small>
              </button>
            )}
            </Fragment>
          ))}
        </div>
      ))}
      <AccountCard catalog={catalog} />
      <button
        type="button"
        className="nav-toggle"
        aria-expanded={!collapsed}
        aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
        onClick={() => setCollapsed((c) => !c)}
      >
        <Icon name={collapsed ? "expand" : "collapse"} />
      </button>
    </nav>
  );
}
