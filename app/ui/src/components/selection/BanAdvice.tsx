import { count, initials, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Draft } from "../../generated/Draft";
import type { Role } from "../../generated/Role";
import type { TierEntry } from "../../generated/TierEntry";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import GameIcon from "../GameIcon";
import Art from "../home/dash/Art";
import { splashOf } from "../home/dash/dash-data";
import { unavailable } from "./Choice";
import { MIN_GAMES } from "./estimate";

/** Bans proposés au plus. */
const PICKS = 8;

/** Gêne attendue : ce que le champion gagne au-delà d'une partie sur deux, fois sa fréquence. */
const threat = (e: TierEntry) => (e.winRate - 0.5) * e.pickRate;

/** Champions forts et souvent joués sur ma voie, hors bannis, pris et visés par un allié. */
export function banCandidates(draft: Draft, entries: TierEntry[], lane: Role | null): TierEntry[] {
  const out = unavailable(draft);
  for (const p of draft.allies) if (p.championId !== 0) out.add(p.championId);
  const seen = new Set<number>();
  return entries
    .filter((e) => (lane === null || e.role === lane) && !out.has(e.championId) && e.games >= MIN_GAMES && threat(e) > 0)
    .sort((a, b) => threat(b) - threat(a))
    .filter((e) => !seen.has(e.championId) && seen.add(e.championId))
    .slice(0, PICKS);
}

interface Props {
  draft: Draft;
  catalog: Catalog | null;
  entries: TierEntry[];
  lane: Role | null;
  /** Affiche la fiche : le ban se fait dans le client. */
  onOpen(championId: number, role: Role): void;
}

export default function BanAdvice({ draft, catalog, entries, lane, onOpen }: Props) {
  const list = banCandidates(draft, entries, lane);
  // Règle Riot : plusieurs choix, sinon ce n'est pas un conseil.
  if (list.length < 2)
    return (
      <p className="sx-none" role="status">
        {t("bans.none")}
      </p>
    );
  const name = (id: number) => championName(catalog, id, "");
  return (
    <>
      <p className="sx-bans-why">{t("bans.why")}</p>
      <ul className="sx-pool few bans" aria-label={t("bans.list")}>
        {list.map((e) => (
          <li key={e.championId}>
            <button type="button" onClick={() => onOpen(e.championId, e.role)}>
              <span className="sx-pool-art" aria-hidden="true">
                <Art src={splashOf(catalog, e.championId, "")} />
              </span>
              <span className="sx-face" aria-hidden="true">
                <GameIcon src={championImage(catalog, e.championId, "")} fallback={initials(name(e.championId))} />
              </span>
              <span className="sx-pool-name">{name(e.championId)}</span>
              <span className="sx-pool-rate">{pct(e.winRate)}</span>
              <span className="sx-pool-games">
                {t("bans.picked", { rate: pct(e.pickRate) })} · {t("champpage.games", { n: count(e.games) })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
