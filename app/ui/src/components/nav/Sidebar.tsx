import { tip } from "../../ui/Tips";
import { Fragment, useRef, useState, type KeyboardEvent } from "react";
import { t, type TKey } from "../../i18n";
import type { Catalog } from "../../generated/Catalog";
import type { RiotId } from "../../generated/RiotId";
import { useAccounts } from "../../account";
import AccountCard from "./AccountCard";
import Glider from "../Glider";
import Icon from "../Icon";
import GameIcon from "../GameIcon";
import { profileIconUrl } from "../../profile-format";
import { NAV_KEY_STEP } from "./keys";
import { SECTIONS, TABS, tabLabel, type Tab } from "../../tabs";

interface Props {
  tab: Tab;
  onTab(t: Tab): void;
  catalog?: Catalog | null;
  /** Ouvre le profil du compte rappelé sous le tableau de bord. */
  onProfile?(id: RiotId): void;
  /** Ouvre mon profil sur Lens. */
  onLens?(id: RiotId): void;
  /** Mon profil est à l'écran. */
  onMyProfile?: boolean;
  /** Une sélection des champions est en cours. */
  selecting?: boolean;
}

const parentOf = (id: Tab): string | undefined => {
  const def = TABS.find((d) => d.id === id);
  return def && "parent" in def ? def.parent : undefined;
};

/** Menu latéral généré depuis le registre : une ligne dans `TABS` = une entrée. */
export default function Sidebar({ tab, onTab, catalog = null, onProfile, onLens, selecting = false, onMyProfile = false }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const active = useAccounts()?.active;
  const me = active?.riotId;
  const shown = TABS.filter((def) => !("hidden" in def && def.hidden));
  // Pendant la sélection, son entrée passe dans un groupe « En jeu » à part.
  const groups = [
    ...SECTIONS.map((s) => ({ id: s.id as string, labelKey: s.labelKey as TKey, tabs: shown.filter((def) => def.section === s.id && !(selecting && def.id === "selection")) })),
    { id: "live", labelKey: "nav.section.live" as TKey, tabs: selecting ? shown.filter((def) => def.id === "selection") : [] },
  ].filter((g) => g.tabs.length > 0);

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
      <Glider vertical />
      {groups.map((g) => (
        <div key={g.id} className={g.id === "live" ? "nav-section live" : "nav-section"} role="group" aria-label={t(g.labelKey)}>
          <div className="nav-title">{t(g.labelKey)}</div>
          {g.tabs.map((def) => (
            <Fragment key={def.id}>
            <button
              type="button"
              className="nav-item"
              aria-current={tab === def.id || parentOf(tab) === def.id ? "page" : undefined}
              aria-label={tabLabel(def.labelKey)}
              {...tip(tabLabel(def.labelKey))}
              onClick={() => onTab(def.id)}
            >
              <span className="nav-icon" aria-hidden="true">
                <Icon name={def.icon} />
              </span>
              <span className="nav-label">{tabLabel(def.labelKey)}</span>
              {selecting && def.id === "selection" && <span className="nav-live" role="img" aria-label={t("nav.selecting")} />}
            </button>
            {/* Le compte affiché, relié au tableau de bord : c'est l'entrée de mon profil. */}
            {def.id === "home" && me && (
              <button
                type="button"
                className="nav-sub"
                aria-label={t("nav.openProfile", { name: `${me.gameName}#${me.tagLine}` })}
                aria-current={onMyProfile ? "page" : undefined}
                {...tip(`${me.gameName}#${me.tagLine}`)}
                onClick={() => onProfile?.(me)}
              >
                <span className="nav-elbow" aria-hidden="true" />
                <span className="nav-avatar" aria-hidden="true">
                  <GameIcon src={active?.account ? profileIconUrl(catalog, active.account.profileIconId) : undefined} fallback={me.gameName.slice(0, 1).toUpperCase()} />
                </span>
                <span className="nav-sub-name">{me.gameName}</span>
                <small>#{me.tagLine}</small>
              </button>
            )}
            {def.id === "home" && me && (
              <button type="button" className="nav-sub nav-lens" aria-label={t("nav.openLens")} {...tip(t("nav.openLens"))} onClick={() => onLens?.(me)}>
                <span className="nav-sub-name">{t("profile.tab.lens")}</span>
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
