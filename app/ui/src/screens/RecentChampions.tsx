import GameIcon from "../components/GameIcon";
import { count } from "../format";
import type { Catalog } from "../generated/Catalog";
import type { ChampionSummary } from "../generated/ChampionSummary";
import { t, plural } from "../i18n";
import { championImage, championName } from "../profile-format";

interface Props {
  /** Déjà lus avec mon profil : aucun appel de plus. */
  champions: readonly ChampionSummary[] | undefined;
  catalog: Catalog | null;
  onChampion(id: number): void;
}

/** Hors partie : mes champions récents, un clic ouvre leur page. Rien sans données. */
export default function RecentChampions({ champions, catalog, onChampion }: Props) {
  if (!champions?.length) return null;
  return (
    <section className="recent-champs">
      <h2>{t("recentChamps.title")}</h2>
      <ul aria-label={t("recentChamps.title")}>
        {champions.map((c) => (
          <li key={c.championId}>
            <button type="button" onClick={() => onChampion(c.championId)}>
              <GameIcon src={championImage(catalog, c.championId, c.championName) || undefined} fallback={<span className="tl-noimg" aria-hidden="true" />} />
              <strong>{championName(catalog, c.championId, c.championName)}</strong>
              <small className="muted">{t(plural(c.games) ? "champpage.games" : "recentChamps.one", { n: count(c.games) })}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
