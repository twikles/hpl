import Facts from "../ui/Facts";
import { memo, useState } from "react";
import type { Catalog } from "../generated/Catalog";
import type { LpGame } from "../generated/LpGame";
import type { LpPoint } from "../generated/LpPoint";
import type { MatchParticipant } from "../generated/MatchParticipant";
import type { MatchScores } from "../generated/MatchScores";
import type { MatchSummary } from "../generated/MatchSummary";
import { count, initials, pct0, ROLE_LABEL, signed } from "../format";
import { dateFormat, LOCALE, t } from "../i18n";
import { championImage, championName, csPerMin, duration, endedAt, kdaRatio } from "../profile-format";
import Art from "../components/home/dash/Art";
import { killParticipation } from "../components/match/match-data";
import { centeredOf, matchLp } from "../components/home/dash/dash-data";
import { scoreOf } from "../components/profile/score-format";
import RoleIcon from "../components/tierlist/RoleIcon";
import GameIcon from "../components/GameIcon";
import { tip } from "../ui/Tips";
import { shortQueue } from "./Reel";
import { useScene } from "./store";

interface Props {
  matches: MatchSummary[];
  /** D'autres parties restent à charger : le dernier jour montré est peut-être incomplet. */
  partial?: boolean;
  puuid: string;
  scores: readonly MatchScores[];
  lp: readonly LpPoint[];
  lpGames?: readonly LpGame[];
  catalog: Catalog | null;
  onOpen(m: MatchSummary): void;
}

const clock = dateFormat({ hour: "2-digit", minute: "2-digit" });
const dayName = dateFormat({ weekday: "long", day: "numeric", month: "long" });
const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** « Aujourd'hui », « Hier », puis « lundi 21 décembre ». */
function dayLabel(at: number): string {
  const ago = Math.round((midnight(Date.now()) - midnight(at)) / 86_400_000);
  const text = ago <= 1 ? relative.format(-ago, "day") : dayName.format(new Date(at));
  return text.charAt(0).toLocaleUpperCase(LOCALE) + text.slice(1);
}

function Items({ items, catalog, trinket }: { items: number[]; catalog: Catalog | null; trinket?: boolean }) {
  return (
    <span className="mt-items">
      {(trinket ? items : items.slice(0, 6)).map((id, i) => {
        const name = catalog?.itemNames[id] ?? (id ? t("match.unknownItem") : "");
        return (
          <span key={i} className={id ? undefined : "none"} {...tip(name || undefined)}>
            {id ? <GameIcon src={catalog?.itemIcons[id]} fallback={initials(name)} /> : null}
            {name && <span className="sr-only">{name}</span>}
          </span>
        );
      })}
    </span>
  );
}

const result = (m: MatchSummary, p: MatchParticipant) => (m.remake ? "remake" : p.win ? "win" : "loss");

interface LineProps extends Pick<Props, "scores" | "lp" | "lpGames" | "catalog"> {
  match: MatchSummary;
  me: MatchParticipant;
  when: string;
  on?: boolean;
  onPeek?(): void;
  onOpen(): void;
}

/** Une partie en une ligne : en couleur gagnée, éteinte perdue. */
export function MatchLine({ match: m, me: p, scores, lp, lpGames, catalog, when, on, onPeek, onOpen }: LineProps) {
  const o = result(m, p);
  const score = scoreOf(scores, m.matchId, p.puuid);
  const change = matchLp(m, p.puuid, lp, lpGames);
  // La durée et les CS n'ont pas leur colonne : au survol du score, et lus. Annulée : pas de rythme à la minute.
  const pace = [duration(m.durationS), `${p.cs} CS`, o !== "remake" && `${csPerMin(p.cs, m.durationS)}/min`].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`match-sum mt ${o}${on ? " on" : ""}`} data-match={m.matchId} onMouseEnter={onPeek} onFocus={onPeek} onClick={onOpen}>
      <Art className="mt-art" src={centeredOf(catalog, p.championId, p.championName)} lazy />
      <span className="mt-res">
        <strong>{t(o === "win" ? "match.win" : o === "loss" ? "match.loss" : "match.remake")}</strong>
        <small>
          <Facts of={[shortQueue(m.queueId), change && `${change.approx ? "≈ " : ""}${signed(change.delta)} LP`]} />
        </small>
      </span>
      <span className="mt-kda" {...tip(pace)}>
        <span className="sr-only">{championName(catalog, p.championId, p.championName)} </span>
        <b className="kda">
          {p.kills}<i>/</i>{p.deaths}<i>/</i>{p.assists}
        </b>
        <small>{kdaRatio(p.kills, p.deaths, p.assists)} KDA</small>
        <span className="sr-only"> {pace}</span>
      </span>
      <span className="mt-score">
        {score && o !== "remake" && (
          <>
            <span className="sr-only">{t("score.label", { n: score.points })}</span>
            <b aria-hidden="true">{score.points}</b>
            <small aria-hidden={!score.badge}>{score.badge ? t(score.badge === "mvp" ? "score.mvp" : "score.ace") : t("score.title")}</small>
          </>
        )}
      </span>
      <Items items={p.items} catalog={catalog} />
      <time>{when}</time>
    </button>
  );
}

interface RowProps extends Omit<LineProps, "when" | "onPeek" | "onOpen"> {
  onPeek(id: string): void;
  onOpen(m: MatchSummary): void;
}

/** Une ligne de l'historique ; mémorisée : en survoler une ne redessine que l'ancienne et la nouvelle. */
const Row = memo(function Row({ onPeek, onOpen, ...line }: RowProps) {
  const m = line.match;
  return (
    <li>
      <MatchLine {...line} when={clock.format(new Date(endedAt(m)))} onPeek={() => onPeek(m.matchId)} onOpen={() => onOpen(m)} />
    </li>
  );
});

/** L'historique, jour par jour ; la partie survolée passe en scène, à droite. */
export default function Matches({ matches, partial = false, puuid, scores, lp, lpGames, catalog, onOpen }: Props) {
  const [at, setAt] = useState<string | null>(null);
  const seat = (m: MatchSummary) => m.participants.find((p) => p.puuid === puuid);
  const shown = matches.filter(seat);
  const star = shown.find((m) => m.matchId === at) ?? shown[0];
  const me = star && seat(star);
  useScene(me ? centeredOf(catalog, me.championId, me.championName) : null, "right", at === null ? 0 : 110);
  if (!star || !me) return null;

  const days = new Map<number, MatchSummary[]>();
  for (const m of shown) {
    const day = midnight(endedAt(m));
    days.set(day, [...(days.get(day) ?? []), m]);
  }

  const kp = killParticipation(me, star);
  const team = (mine: boolean) => star.participants.filter((p) => (p.teamId === me.teamId) === mine);
  const note = scoreOf(scores, star.matchId, puuid);

  return (
    <>
      <div className="mt-days">
        {[...days].map(([day, list], i) => {
          const played = list.filter((m) => !m.remake);
          const wins = played.filter((m) => seat(m)!.win).length;
          return (
            <section key={day}>
              <h2>
                {dayLabel(day)}
                {!(partial && i === days.size - 1) && <small> {t("scene.dayRecord", { w: wins, l: played.length - wins })}</small>}
              </h2>
              <ul>
                {list.map((m) => {
                  const p = seat(m)!;
                  return (
                    <Row key={m.matchId} {...{ match: m, me: p, scores, lp, lpGames, catalog, onOpen }} on={m === star} onPeek={setAt} />
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <aside className="star">
        <div key={star.matchId}>
            <p className="star-lane">
              {me.role && (
                <>
                  <RoleIcon role={me.role} /> {ROLE_LABEL[me.role]}
                </>
              )}
              <span>{duration(star.durationS)}</span>
            </p>
            <h2>{championName(catalog, me.championId, me.championName)}</h2>
            <p className="star-main">
              <strong className={result(star, me)}>{t(star.remake ? "match.remake" : me.win ? "match.win" : "match.loss")}</strong>
            </p>
            <dl className="figures">
              <div>
                <dt>{t("tiles.short.csMin")}</dt>
                <dd>{csPerMin(me.cs, star.durationS)}</dd>
              </div>
              <div>
                <dt>{t("tiles.short.kp")}</dt>
                <dd>{kp === null ? "—" : pct0(kp)}</dd>
              </div>
              <div>
                <dt>{t("match.damage")}</dt>
                <dd>{count(me.damage)}</dd>
              </div>
              {note && !star.remake && (
                <div>
                  <dt>{t("score.title")}</dt>
                  <dd>{note.points}</dd>
                </div>
              )}
            </dl>
            <div className="star-teams">
              {([true, false] as const).map((mine) => (
                <div key={String(mine)}>
                  <small>{t(mine ? "scene.team" : "scene.foes")}</small>
                  {team(mine).map((p, i) => (
                    <span key={i} className={p === me ? "me" : undefined}>
                      <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={null} />
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
      </aside>
    </>
  );
}
