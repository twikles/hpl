// Une équipe de la partie : cinq bandes illustrées, comme en Sélection.
import type { Catalog } from "../../generated/Catalog";
import type { LiveDetails } from "../../generated/LiveDetails";
import type { LiveGame } from "../../generated/LiveGame";
import type { LiveParticipant } from "../../generated/LiveParticipant";
import { count, pct0, ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import { t } from "../../i18n";
import { championName, rankLabel, winRate } from "../../profile-format";
import { tip } from "../../ui/Tips";
import { Bans } from "../selection/Teams";
import RoleIcon from "../tierlist/RoleIcon";
import Art from "../home/dash/Art";
import GameIcon from "../GameIcon";
import { centeredOf } from "../home/dash/dash-data";
import PlayerNoteBox from "../notes/PlayerNoteBox";
import { BLUE, RED, bansOf, team } from "./live-format";

interface Props {
  game: LiveGame;
  me: string;
  /** Nom du joueur consulté quand ce n'est pas soi (on ne tutoie pas). */
  other: string | null;
  catalog: Catalog | null;
  /** Rang et maîtrise ; `null` tant qu'ils ne sont pas lus. */
  details: LiveDetails | null;
  onOpen(p: LiveParticipant): void;
}

function Player({ p, me, other, foe, catalog, details, onOpen }: Omit<Props, "game"> & { p: LiveParticipant; foe: boolean }) {
  const name = p.riotId ? `${p.riotId.gameName}#${p.riotId.tagLine}` : null;
  // Rien sur un joueur masqué ni un bot, quoi que dise le serveur.
  const seen = !p.bot && !!p.riotId && !!p.puuid;
  const d = seen ? details?.players.find((x) => x.puuid === p.puuid) : undefined;
  const ranked = d?.solo ?? d?.flex;
  const games = ranked ? ranked.wins + ranked.losses : 0;
  const rank = ranked ? `${rankLabel(ranked.tier, ranked.division)} · ${ranked.lp} LP` : d ? t("live.unranked") : null;
  const form = ranked && games > 0 ? t("live.winRate", { rate: pct0(winRate(ranked.wins, games)), games }) : null;
  const mastery = d?.mastery ? (d.mastery.points === 0 ? t("draft.firstTime") : t("live.mastery", { points: count(d.mastery.points) })) : null;
  const spells = [p.spell1Id, p.spell2Id].map((id) => catalog?.spellNames[id] ?? t("live.unknownSpell")).join(" / ");
  // Comme sur op.gg : les deux sorts, la rune principale et le second arbre.
  const runes = [p.keystoneId, p.subStyle].filter((id): id is number => !!id);
  const runeNames = runes.map((id) => catalog?.runeNames?.[id]).filter(Boolean).join(" / ");
  const role = p.role ? (p.roleSure ? ROLE_LABEL[p.role] : t("live.role", { role: ROLE_LABEL[p.role] })) : null;
  const shown = p.bot ? t("live.bot") : p.puuid === me && !other ? t("loading.you") : (p.riotId?.gameName ?? t("live.hidden"));
  return (
    <li className={p.puuid === me ? "me" : foe ? "foe" : undefined} {...tip([name, role, rank, form, mastery, spells, runeNames].filter(Boolean).join(" · "))}>
      <Art src={centeredOf(catalog, p.championId, "")} />
      <span className="dr-seat">
        {/* L'écran le dit déjà au centre ; ici, le cadre rouge suffit. */}
        {foe && <span className="sr-only">{t("lx.opponent")}</span>}
        <strong>{championName(catalog, p.championId, "")}</strong>
        <small>
          {p.role && <RoleIcon role={p.role} />}
          {name && !p.bot ? (
            <button type="button" aria-label={t("live.open", { name })} onClick={() => onOpen(p)}>
              {shown}
            </button>
          ) : (
            <span className="lv-who">{shown}</span>
          )}
          <span className="lv-kit" aria-hidden="true">
            {[p.spell1Id, p.spell2Id].map((id, i) => (
              <GameIcon key={`s${i}`} src={catalog?.spellIcons?.[id]} fallback={null} />
            ))}
            {runes.map((id) => (
              <GameIcon key={id} src={catalog?.runeIcons?.[id]} fallback={null} />
            ))}
          </span>
        </small>
        {rank && <small className="lv-stats">{rank}</small>}
        {(form || mastery) && <small className="lv-stats">{[form, mastery].filter(Boolean).join(" · ")}</small>}
        {role && <span className="sr-only live-role">{role}</span>}
        <span className="sr-only live-spells">{spells}</span>
        {runeNames && <span className="sr-only live-runes">{runeNames}</span>}
      </span>
      {/* Jamais sur un bot ni un joueur masqué (sans Riot ID) : pas de dé-anonymisation. */}
      {seen && p.riotId && <PlayerNoteBox key={p.puuid} puuid={p.puuid} riotId={p.riotId} />}
    </li>
  );
}

/** Une des deux équipes : `mine`, celle du joueur affiché, à gauche. */
export default function LiveTeam({ game, side, foe, ...rest }: Props & { side: "mine" | "theirs"; foe?: string }) {
  const { me, other, catalog } = rest;
  const own = game.participants.find((p) => p.puuid === me)?.teamId;
  const id = (own ?? BLUE) === BLUE ? (side === "mine" ? BLUE : RED) : side === "mine" ? RED : BLUE;
  const order = (p: LiveParticipant) => ROLE_BUTTONS.findIndex((r) => r.role === p.role);
  const players = team(game.participants, id);
  // Rangés par voie seulement quand les cinq en ont une.
  if (players.every((p) => p.role)) players.sort((a, b) => order(a) - order(b));
  const bans = bansOf(game.bans, id).map((b) => b.championId);
  const label = own === undefined ? t(id === BLUE ? "match.blueTeam" : "match.redTeam") : t(side === "mine" ? (other ? "live.theirTeam" : "loading.yourTeam") : "loading.enemyTeam");
  return (
    <section className={`dr-team ${side}`} aria-label={label}>
      <header>
        <h2>{label}</h2>
      </header>
      <ul aria-label={label}>
        {players.map((p, i) => (
          <Player key={p.puuid || `bot-${i}`} p={p} foe={foe !== undefined && p.puuid === foe} {...rest} />
        ))}
      </ul>
      {bans.length > 0 && <Bans ids={bans} label={side === "theirs" ? "draft.bansTheirs" : other ? "lx.theirBans" : "draft.bansMine"} cls={side} catalog={catalog} />}
    </section>
  );
}
