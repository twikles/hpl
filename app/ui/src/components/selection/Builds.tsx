import type { ReactNode } from "react";
import { count, nameOr, pct, ROLE_BUTTONS, ROLE_LABEL, toned } from "../../format";
import type { AppState } from "../../generated/AppState";
import type { Catalog } from "../../generated/Catalog";
import type { Role } from "../../generated/Role";
import type { Selection } from "../../generated/Selection";
import { championImage } from "../../profile-format";
import { t } from "../../i18n";
import GameIcon from "../GameIcon";
import RoleIcon from "../tierlist/RoleIcon";

interface Props {
  state: AppState;
  /** `null` : pas encore de champion survolé ni verrouillé. */
  selection: Selection | null;
  catalog: Catalog | null;
  /** Bloc des contres, au-dessus des builds. */
  counters?: ReactNode;
  /** Choix de l'adversaire, entre le portrait et les rôles. */
  versus?: ReactNode;
  /** Parties des pros, sous les builds. */
  pros?: ReactNode;
  onRole(role: Role): void;
  onChoose(runes: number, core: number): void;
}

/** Colonne gauche : champion, rôle, chiffres et liste des builds. */
export default function Builds({ state, selection, catalog, counters, versus, pros, onRole, onChoose }: Props) {
  const { stats, labels, buildChoice } = state;
  const name = selection ? labels?.championName || t("champion.fallbackName", { id: selection.championId }) : t("draft.empty");
  const role = state.role ?? selection?.role ?? stats?.role ?? null;
  const rune = (id: number) => nameOr(labels?.runeNames, id);
  const item = (id: number) => nameOr(labels?.itemNames, id);
  const runeIcon = (id: number) => labels?.runeIcons?.[id] ?? catalog?.runeIcons?.[id];
  const figure = (value: number | undefined, format: (n: number) => string) =>
    value !== undefined ? format(value) : state.loading ? <span className="skel line" /> : "—";

  // Le build recommandé, puis les variantes qui en diffèrent.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const builds = !stats
    ? []
    : [
        { runes: 0, core: 0, title: t("draft.recommended"), page: stats.runes.value, items: stats.coreItems.value, rated: stats.coreItems },
        ...stats.coreVariants.flatMap((v, i) =>
          same(v.value, stats.coreItems.value)
            ? []
            : [{ runes: 0, core: i + 1, title: t("draft.itemVariant", { n: i + 1 }), page: stats.runes.value, items: v.value, rated: v }],
        ),
        ...stats.runeVariants.flatMap((v, i) =>
          same(v.value, stats.runes.value)
            ? []
            : [{ runes: i + 1, core: 0, title: t("draft.runeVariant", { n: i + 1 }), page: v.value, items: stats.coreItems.value, rated: v }],
        ),
      ];

  return (
    <section className="sx-builds" aria-label={t("champion.aria")}>
      <div className="sx-pick">
        <GameIcon
          src={(selection && (labels?.championImage || championImage(catalog, selection.championId, ""))) || undefined}
          fallback={<span className="sx-noimg">{selection ? name.slice(0, 2).toUpperCase() : "?"}</span>}
        />
        {versus}
        <div className="sx-roles" role="group" aria-label={t("champion.role")}>
          {ROLE_BUTTONS.map((b) => (
            <button key={b.role} type="button" aria-pressed={role === b.role} title={ROLE_LABEL[b.role]} disabled={!selection} onClick={() => onRole(b.role)}>
              <RoleIcon role={b.role} />
              <span className="sr-only">{b.short}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="sx-who">
        <h2 title={name}>{name}</h2>
        {selection && (
          <small>
            <span>{selection.locked ? t("champion.locked") : t("champion.picking")}</span>
            <span>{selection.role ? t("champion.assigned", { role: ROLE_LABEL[selection.role] }) : t("champion.noRole")}</span>
          </small>
        )}
      </div>
      {counters}
      <h3>{t("draft.builds")}</h3>
      {builds.length === 0 ? (
        state.loading ? (
          <div className="sx-skel-list" role="status" aria-label={t("runes.loading")}>
            <span className="skel block" />
            <span className="skel block" />
            <span className="skel block" />
          </div>
        ) : (
          <p className="muted">{selection ? t("runes.noStats") : "—"}</p>
        )
      ) : (
        <ul className="sx-list" aria-label={t("draft.builds")}>
          {builds.map((b) => (
            <li key={`${b.runes}-${b.core}`}>
              <button
                type="button"
                aria-pressed={buildChoice.runes === b.runes && buildChoice.core === b.core}
                aria-label={t("draft.buildRow", { title: b.title, rune: rune(b.page.perkIds[0]!), items: b.items.map(item).join(", "), winRate: pct(b.rated.winRate), games: count(b.rated.games) })}
                onClick={() => onChoose(b.runes, b.core)}
              >
                <span className="sx-row-title">
                  <strong>{b.title}</strong>
                  <small>{t("champpage.games", { n: count(b.rated.games) })}</small>
                </span>
                <span className="sx-row-icons" aria-hidden="true">
                  <GameIcon src={runeIcon(b.page.perkIds[0]!)} fallback={null} />
                  <GameIcon src={runeIcon(b.page.subStyleId)} fallback={null} />
                  {b.items.map((id) => (
                    <GameIcon key={id} src={labels?.itemIcons?.[id] ?? catalog?.itemIcons?.[id]} fallback={null} />
                  ))}
                </span>
                <span className={!toned(b.rated.games) ? "sx-pill" : b.rated.winRate >= 0.5 ? "sx-pill up" : "sx-pill down"}>{pct(b.rated.winRate)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* Sans build ni chargement, quatre tirets n'apprennent rien. */}
      {selection && (stats || state.loading) && (
        <dl className="sx-figures">
          {(
            [
              ["champion.winrate", figure(stats?.winRate, pct)],
              ["champion.pickRate", figure(stats?.pickRate, pct)],
              ["champion.banRate", figure(stats?.banRate, pct)],
              ["champion.games", figure(stats?.games, count)],
            ] as const
          ).map(([key, value]) => (
            <div key={key}>
              <dt>{t(key)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {pros}
    </section>
  );
}
