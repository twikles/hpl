import Select from "../Select";
import type { ReactNode, RefObject } from "react";
import { count } from "../../format";
import { t, LANG } from "../../i18n";
import Icon from "../Icon";
import RoleFilter from "../page/RoleFilter";
import { activeCount, AVAILABILITIES, availabilityOf, NO_FILTERS, RARITIES, rarityLabel, tally, type Filters, type Item, type Status, type Tally, type View } from "./format";

const STATUSES: readonly Status[] = ["all", "owned", "missing"];

const ratio = ({ owned, total }: Tally) => `${count(owned)}/${count(total)}`;
const toggle = <T,>(list: readonly T[], value: T): T[] => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

interface CheckProps {
  label: string;
  /** Rareté : losange de sa couleur. */
  tone?: string;
  icon?: ReactNode;
  entry: Tally;
  checked: boolean;
  onChange(): void;
}

function Check({ label, tone, icon, entry, checked, onChange }: CheckProps) {
  return (
    <label className="col-check">
      <input type="checkbox" checked={checked} onChange={onChange} />
      {tone && <span className={`col-gem r-${tone}`} aria-hidden="true" />}
      {icon}
      <span>{label}</span>
      <span className="col-tally">{ratio(entry)}</span>
    </label>
  );
}

function Field({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: [string, Tally][]; onChange(v: string): void }) {
  return (
    <div className="col-field">
      <span className="label" aria-hidden="true">{label}</span>
      <Select
        label={label}
        value={value}
        onChange={onChange}
        options={[{ value: "", label: all }, ...options.map(([v, entry]) => ({ value: v, label: t("collection.option", { label: entry.label, ratio: ratio(entry) }) }))]}
      />
    </div>
  );
}

interface Props {
  view: View;
  /** Tous les éléments de la vue : les comptes ne dépendent pas des filtres. */
  all: readonly Item[];
  filters: Filters;
  onChange(filters: Filters): void;
  /** `"off"` : le serveur ne donne pas les postes ; `null` : pas encore répondu. */
  roles: "on" | "off" | null;
  searchRef?: RefObject<HTMLInputElement | null>;
}

/** Colonne de filtres à gauche. Un filtre sans aucune valeur connue n'est pas montré. */
export default function FilterColumn({ view, all, filters, onChange, roles, searchRef }: Props) {
  const set = (part: Partial<Filters>) => onChange({ ...filters, ...part });
  const active = activeCount(filters);
  const skins = view === "skins" ? all : [];
  const alpha = (m: Map<string, Tally>) => [...m].sort((a, b) => a[1].label.localeCompare(b[1].label, LANG));
  const champions = alpha(tally(skins, (i) => String(i.championId), (i) => i.champion));
  const lines = alpha(tally(skins, (i) => i.line, (_, v) => v));
  const rarities = tally(skins, (i) => i.rarity, (_, v) => v);
  const availability = tally(skins, availabilityOf, (_, v) => v);
  const worlds = tally(skins, (i) => (i.worlds ? "worlds" : null), (_, v) => v).get("worlds");

  return (
    <aside className="col-filters" aria-label={t("collection.filters")}>
      <div className="col-filters-head">
        <Icon name="sliders" size={16} />
        <strong>{t("collection.filtersTitle")}</strong>
        {active > 0 && (
          <>
            <span className="col-active" data-testid="col-active">
              {active}
            </span>
            <button
              type="button"
              className="col-reset"
              onClick={() => {
                onChange(NO_FILTERS);
                // Le bouton disparaît : le focus va à la recherche.
                searchRef?.current?.focus();
              }}
            >
              {t("collection.reset")}
            </button>
          </>
        )}
      </div>
      <label className="col-search">
        <Icon name="search" size={16} />
        <input
          ref={searchRef}
          type="search"
          aria-label={t("collection.search")}
          value={filters.query}
          placeholder={t("collection.searchPlaceholder")}
          onChange={(e) => set({ query: e.target.value })}
        />
      </label>
      <div className="col-status" role="group" aria-label={t("collection.status")}>
        {STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={filters.status === s} onClick={() => set({ status: s })}>
            {t(`collection.status.${s}`)}
          </button>
        ))}
      </div>
      {champions.length > 0 && (
        <Field
          label={t("collection.champion")}
          all={t("collection.champion.all")}
          value={filters.champion}
          options={champions}
          onChange={(champion) => set({ champion })}
        />
      )}
      {lines.length > 0 && (
        <Field label={t("collection.line")} all={t("collection.line.all")} value={filters.line} options={lines} onChange={(line) => set({ line })} />
      )}
      {worlds && <Check label={t("collection.worlds")} icon={<Icon name="trophy" size={14} />} entry={worlds} checked={filters.worlds} onChange={() => set({ worlds: !filters.worlds })} />}
      {rarities.size > 0 && (
        <div role="group" aria-label={t("collection.rarity")} className="col-checks">
          <span className="label">{t("collection.rarity")}</span>
          {RARITIES.filter((r) => rarities.has(r)).map((r) => (
            <Check
              key={r}
              label={rarityLabel(r)}
              tone={r}
              entry={rarities.get(r)!}
              checked={filters.rarities.includes(r)}
              onChange={() => set({ rarities: toggle(filters.rarities, r) })}
            />
          ))}
        </div>
      )}
      {availability.size > 0 && (
        <div role="group" aria-label={t("collection.availability")} className="col-checks">
          <span className="label">{t("collection.availability")}</span>
          {AVAILABILITIES.filter((a) => availability.has(a)).map((a) => (
            <Check
              key={a}
              label={t(`collection.availability.${a}`)}
              entry={availability.get(a)!}
              checked={filters.availability.includes(a)}
              onChange={() => set({ availability: toggle(filters.availability, a) })}
            />
          ))}
        </div>
      )}
      {roles === "on" && (
        <div className="col-roles">
          <span className="label">{t("collection.roles")}</span>
          <RoleFilter label={t("collection.roles")} allLabel={t("collection.allRoles")} value={filters.role} onChange={(role) => set({ role })} />
        </div>
      )}
      {roles === "off" && <p className="col-note">{t("collection.rolesOff")}</p>}
    </aside>
  );
}
