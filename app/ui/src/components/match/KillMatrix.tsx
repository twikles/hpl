import Info from "../page/Info";
import { tip } from "../../ui/Tips";
import { useRef, useState, type KeyboardEvent } from "react";
import type { Catalog } from "../../generated/Catalog";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t } from "../../i18n";
import { ordered, type OpenMatch } from "./match-data";
import { champOf, ChampFace, nameOfPlayer } from "./parts";

const MOVES: { [key: string]: [number, number] | undefined } = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Home: [0, -Infinity], End: [0, Infinity] };

const total = (list: number[]) => list.reduce((n, v) => n + v, 0);

/** « Qui a tué qui » : une ligne par tueur, une colonne par victime, équipe bleue d'abord. */
export default function KillMatrix({ open, catalog, data }: { open: OpenMatch; catalog: Catalog | null; data: MatchTimeline }) {
  const players = ordered(open.match);
  // La chronologie suit l'ordre du résumé, pas celui de l'écran.
  const at = players.map((p) => open.match.participants.indexOf(p));
  const kills = at.map((i) => at.map((j) => data.kills[i]?.[j] ?? 0));
  const deaths = players.map((_, c) => total(kills.map((row) => row[c]!)));
  const executions = at.map((i) => data.executions[i] ?? 0);
  const size = players.length;
  const cells = useRef<(HTMLTableCellElement | null)[]>([]);
  const [focus, setFocus] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const active = hover ?? (focused ? focus : null);
  const row = active === null ? -1 : Math.floor(active / size);
  const col = active === null ? -1 : active % size;

  const sentence = (r: number, c: number) => {
    const names = { killer: nameOfPlayer(players[r]!, catalog), victim: nameOfPlayer(players[c]!, catalog) };
    const n = kills[r]![c]!;
    if (r === c && n === 0) return t("game.kills.self", names);
    if (players[r]!.teamId === players[c]!.teamId && n === 0) return t("game.kills.sameTeam", names);
    return t(n === 0 ? "game.kills.none" : n === 1 ? "game.kills.once" : "game.kills.times", { ...names, n });
  };

  const onKey = (e: KeyboardEvent) => {
    const move = MOVES[e.key];
    if (!move) return;
    e.preventDefault();
    const clamp = (v: number) => Math.min(size - 1, Math.max(0, v));
    const next = clamp(Math.floor(focus / size) + move[0]) * size + clamp((focus % size) + move[1]);
    setHover(null);
    cells.current[next]?.focus();
  };

  const who = (i: number) => (
    <>
      <span aria-hidden="true">
        <ChampFace p={players[i]!} catalog={catalog} size={26} />
      </span>
      <span className="sr-only">
        {nameOfPlayer(players[i]!, catalog)}, {champOf(players[i]!, catalog)}
      </span>
    </>
  );
  const side = (i: number) => (players[i]!.teamId === 100 ? "blue" : "red");

  return (
    <section className="gd-card gd-kills">
      <div className="gd-matrix-head">
        <h2>{t("game.kills.title")}</h2>
        <Info text={t("game.kills.help")} />
      </div>
      <div className="gd-kills-scroll">
        <table role="grid" aria-label={t("game.kills.title")} onKeyDown={onKey} onMouseLeave={() => setHover(null)}>
          <thead>
            <tr>
              <th scope="col" className="gd-kills-who">
                {t("game.kills.corner")}
              </th>
              {players.map((p, c) => (
                <th key={p.puuid} scope="col" className={`${side(c)}${c === col ? " cross" : ""}`} {...tip(nameOfPlayer(p, catalog))}>
                  {who(c)}
                </th>
              ))}
              <th scope="col" className="gd-kills-sum">
                {t("game.kills.total")}
              </th>
            </tr>
          </thead>
          <tbody>
            {players.map((p, r) => (
              <tr key={p.puuid}>
                <th scope="row" className={`gd-kills-who ${side(r)}${r === row ? " cross" : ""}`}>
                  <span aria-hidden="true">
                    <ChampFace p={p} catalog={catalog} size={26} />
                  </span>
                  <span className="gd-kills-name">{nameOfPlayer(p, catalog)}</span>
                  <span className="sr-only">, {champOf(p, catalog)}</span>
                </th>
                {kills[r]!.map((n, c) => {
                  const i = r * size + c;
                  const mates = p.teamId === players[c]!.teamId;
                  return (
                    <td
                      key={players[c]!.puuid}
                      ref={(el) => {
                        cells.current[i] = el;
                      }}
                      role="gridcell"
                      tabIndex={i === focus ? 0 : -1}
                      aria-label={sentence(r, c)}
                      className={`mono${n > 0 ? " hit" : ""}${i === active ? " at" : r === row || c === col ? " cross" : ""}`}
                      onFocus={() => {
                        setFocus(i);
                        setFocused(true);
                      }}
                      onBlur={() => setFocused(false)}
                      onMouseEnter={() => setHover(i)}
                    >
                      {mates && n === 0 ? "·" : n}
                    </td>
                  );
                })}
                <td className="mono gd-kills-sum">{total(kills[r]!)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="gd-kills-who">
                {t("game.kills.total")}
              </th>
              {deaths.map((n, c) => (
                <td key={players[c]!.puuid} className="mono gd-kills-sum">
                  {n}
                </td>
              ))}
              <td className="mono gd-kills-sum">{total(deaths)}</td>
            </tr>
            <tr>
              <th scope="row" className="gd-kills-who">
                {t("game.kills.executions")}
              </th>
              {executions.map((n, c) => (
                <td key={players[c]!.puuid} className="mono">
                  {n}
                </td>
              ))}
              <td className="mono">{total(executions)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {/* Visuel seulement : chaque case porte la même phrase pour les lecteurs d'écran. */}
      <p className="gd-kills-read" aria-hidden="true">
        {active === null ? t("game.kills.pick") : sentence(row, col)}
      </p>
    </section>
  );
}
