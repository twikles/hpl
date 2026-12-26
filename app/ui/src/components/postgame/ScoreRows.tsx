import Facts from "../../ui/Facts";
import { tip } from "../../ui/Tips";
import type { Catalog } from "../../generated/Catalog";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { RiotId } from "../../generated/RiotId";
import { count, initials, nameOr } from "../../format";
import { t } from "../../i18n";
import { championImage } from "../../profile-format";
import GameIcon from "../GameIcon";
import { sideTotals } from "../match/match-data";
import { champOf, nameOfPlayer } from "../match/parts";

interface Props {
  match: MatchSummary;
  puuid: string;
  catalog: Catalog | null;
  onPlayer(id: RiotId): void;
}

const empty = <span className="pg-void" aria-hidden="true" />;

function Row({ p, match, puuid, catalog, onPlayer }: Props & { p: MatchParticipant }) {
  const mine = p.puuid === puuid;
  const team = match.participants.find((x) => x.puuid === puuid)?.teamId;
  const champion = champOf(p, catalog);
  const full = p.gameName && p.tagLine ? `${p.gameName}#${p.tagLine}` : null;
  return (
    <li className={`pg-row${mine ? " me" : p.teamId === team ? " ally" : " enemy"}`}>
      <span className="pg-face" {...tip(champion)}>
        <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={<span aria-hidden="true">{initials(champion)}</span>} />
        <span className="sr-only">{champion}</span>
        <span className="pg-level" {...tip(t("game.level", { n: p.championLevel }))}>
          {p.championLevel}
        </span>
      </span>
      <span className="pg-spells">
        {p.spells.map((id, i) => {
          const name = nameOr(catalog?.spellNames, id);
          return (
            <span key={i} {...tip(name)}>
              <GameIcon src={catalog?.spellIcons[id]} fallback={<span aria-hidden="true" />} />
              <span className="sr-only">{name}</span>
            </span>
          );
        })}
      </span>
      {mine ? (
        <span className="pg-name">{t("game.you")}</span>
      ) : full ? (
        <button type="button" className="pg-name" aria-label={t("game.open", { name: full })} onClick={() => onPlayer({ gameName: p.gameName, tagLine: p.tagLine })}>
          {p.gameName}
        </button>
      ) : (
        <span className="pg-name">{nameOfPlayer(p, catalog)}</span>
      )}
      <span className="pg-kda">
        {p.kills} / {p.deaths} / {p.assists}
      </span>
      <span className="pg-items">
        {Array.from({ length: 6 }, (_, i) => {
          const id = p.items[i];
          if (!id) return <span key={i}>{empty}</span>;
          const name = nameOr(catalog?.itemNames, id);
          return (
            <span key={i} {...tip(name)}>
              <GameIcon src={catalog?.itemIcons[id]} fallback={empty} />
              <span className="sr-only">{name}</span>
            </span>
          );
        })}
      </span>
      <span className="pg-cs">
        {p.cs}
        <span className="sr-only"> {t("postgame.col.cs")}</span>
      </span>
      <span className="pg-gold">
        {count(p.gold)}
        <span className="sr-only"> {t("postgame.col.gold")}</span>
      </span>
    </li>
  );
}

/** Les deux équipes, la tienne d'abord. */
export default function ScoreRows(props: Props) {
  const { match, puuid } = props;
  const team = match.participants.find((p) => p.puuid === puuid)?.teamId ?? 100;
  return (
    <>
      {[team, team === 100 ? 200 : 100].map((id) => {
        const totals = sideTotals(match, id);
        const title = t(id === team ? "postgame.ourTeam" : "postgame.theirTeam");
        return (
          <div key={id} className={`pg-team${id === team ? "" : " enemy"}`}>
            <div className="pg-team-head">
              <h3>{title}</h3>
              <span>
                <Facts of={[`${totals.kills} / ${totals.deaths} / ${totals.assists}`, t("postgame.teamGold", { n: count(totals.gold) })]} />
              </span>
            </div>
            {/* Sur les deux équipes : côte à côte, leurs lignes restent à la même hauteur. Chaque cellule dit déjà sa colonne aux lecteurs d'écran. */}
            <div className="pg-row pg-cols" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span className="pg-cs">{t("postgame.col.cs")}</span>
              <span className="pg-gold">{t("postgame.col.gold")}</span>
            </div>
            <ul aria-label={title}>
              {match.participants
                .filter((p) => p.teamId === id)
                // Plusieurs bots partagent le même puuid.
                .map((p, i) => (
                  <Row key={`${p.puuid}-${i}`} p={p} {...props} />
                ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}
