// Les dix joueurs de la partie en une bande : portrait, nom, rang, note.
import type { Catalog } from "../../generated/Catalog";
import type { LiveDetails } from "../../generated/LiveDetails";
import type { LiveGame } from "../../generated/LiveGame";
import type { LiveParticipant } from "../../generated/LiveParticipant";
import { count, ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import { t } from "../../i18n";
import { championImage, championName, rankLabel } from "../../profile-format";
import { tip } from "../../ui/Tips";
import GameIcon from "../GameIcon";
import PlayerNoteBox from "../notes/PlayerNoteBox";
import { BLUE, RED, bansOf, rankText, team } from "./live-format";

interface Props {
  game: LiveGame;
  me: string;
  /** Nom du joueur consulté quand ce n'est pas soi (on ne tutoie pas). */
  other: string | null;
  details: LiveDetails | null;
  catalog: Catalog | null;
  onOpen(p: LiveParticipant): void;
}

function Player({ p, me, other, details, catalog, onOpen }: Omit<Props, "game"> & { p: LiveParticipant }) {
  const name = p.riotId ? `${p.riotId.gameName}#${p.riotId.tagLine}` : null;
  // Rien sur un joueur masqué ni un bot, quoi que dise le serveur.
  const seen = !p.bot && !!p.riotId && !!p.puuid;
  const d = details?.players.find((x) => x.puuid === p.puuid);
  // « Non classé » seulement si le serveur a bien répondu, sans partiel, avec ce joueur et sans rang.
  const unranked = !!d && !d.solo && !details?.partial;
  const rank = !seen ? "" : d?.solo ? rankLabel(d.solo.tier, d.solo.division) : unranked ? t("account.unranked") : "";
  const spells = [p.spell1Id, p.spell2Id].map((id) => catalog?.spellNames[id] ?? t("live.unknownSpell")).join(" / ");
  // Ce qui ne tient pas dans la bande : lu par les lecteurs d'écran et au survol.
  const lines = [
    p.role ? ["live-role", t("live.role", { role: ROLE_LABEL[p.role] })] : null,
    ["live-spells", spells],
    seen && d?.solo ? ["live-rank", rankText(d.solo)] : null,
    seen && d?.mastery ? ["live-mastery", t("live.mastery", { level: d.mastery.level, points: count(d.mastery.points) })] : null,
  ].filter((line): line is string[] => !!line);
  const champion = championName(catalog, p.championId, "");
  const shown = p.bot ? t("live.bot") : p.puuid === me && !other ? t("loading.you") : (p.riotId?.gameName ?? t("live.hidden"));
  return (
    <li className={p.puuid === me ? "lv-player me" : "lv-player"} {...tip([champion, name, ...lines.map((l) => l[1])].filter(Boolean).join(" · "))}>
      <GameIcon src={championImage(catalog, p.championId, "") || undefined} fallback={<span className="tl-noimg" aria-hidden="true" />} />
      <span className="sr-only">{champion}</span>
      <span className="lv-id">
        {name && !p.bot ? (
          <button type="button" aria-label={t("live.open", { name })} onClick={() => onOpen(p)}>
            {shown}
          </button>
        ) : (
          <span className="lv-name">{shown}</span>
        )}
        <span className="lv-rank">{rank}</span>
      </span>
      {lines.map(([kind, text]) => (
        <p key={kind} className={`sr-only ${kind}`}>
          {text}
        </p>
      ))}
      {/* Jamais sur un bot ni un joueur masqué (sans Riot ID) : pas de dé-anonymisation. */}
      {seen && p.riotId && <PlayerNoteBox key={p.puuid} puuid={p.puuid} riotId={p.riotId} />}
    </li>
  );
}

/** Les deux équipes, la mienne d'abord. */
export default function LivePlayers({ game, ...rest }: Props) {
  const { me, other, catalog } = rest;
  const mine = game.participants.find((p) => p.puuid === me)?.teamId;
  const order = (p: LiveParticipant) => ROLE_BUTTONS.findIndex((r) => r.role === p.role);
  return (
    <div className="lv-teams">
      {[BLUE, RED]
        .sort((a, b) => (a === mine ? -1 : b === mine ? 1 : a - b))
        .map((id) => {
          const players = team(game.participants, id);
          // Rangés par voie seulement quand les cinq en ont une.
          if (players.every((p) => p.role)) players.sort((a, b) => order(a) - order(b));
          const bans = bansOf(game.bans, id);
          const banned = bans.length ? `${t("live.bans")} ${bans.map((b) => championName(catalog, b.championId, "")).join(", ")}` : undefined;
          const foe = mine !== undefined ? id !== mine : id === RED;
          const label = mine !== undefined ? t(id === mine ? (other ? "live.theirTeam" : "loading.yourTeam") : "loading.enemyTeam") : t(id === BLUE ? "match.blueTeam" : "match.redTeam");
          return (
            <section key={id} className={foe ? "lv-team foe" : "lv-team"} aria-label={label}>
              <ul {...tip(banned)}>
                {players.map((p, i) => (
                  <Player key={p.puuid || `bot-${i}`} p={p} {...rest} />
                ))}
              </ul>
              {banned && <p className="sr-only live-bans">{banned}</p>}
            </section>
          );
        })}
    </div>
  );
}
