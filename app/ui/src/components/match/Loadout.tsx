import { tip } from "../../ui/Tips";
import { runeTitle } from "../../profile-format";
import { useState, type CSSProperties } from "react";
import { nameOr } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { t, type TKey } from "../../i18n";
import { ordered, type OpenMatch } from "./match-data";
import { champOf, ChampFace, nameOfPlayer, Pic } from "./parts";
import Purchases from "./Purchases";
import TimelineGate from "./Timeline";
import type { OnDemand } from "./useOnDemand";

const CASTS: readonly TKey[] = ["extstats.castQ", "extstats.castW", "extstats.castE", "extstats.castR", "extstats.castD", "extstats.castF"];
/** Même ordre que le serveur. */
const PINGS: readonly TKey[] = ["ping.allIn", "ping.assist", "ping.missing", "ping.onMyWay", "ping.vision", "ping.back", "ping.danger", "ping.push"];

/** Runes, sorts et objets d'un des dix joueurs. */
export default function Loadout({ open, catalog, timeline }: { open: OpenMatch; catalog: Catalog | null; timeline: OnDemand<MatchTimeline> }) {
  const players = ordered(open.match);
  const [picked, setPicked] = useState(open.puuid);
  const p = players.find((x) => x.puuid === picked) ?? players[0]!;
  const style = (id: number) => (id > 0 ? nameOr(catalog?.runeNames, id) : "—");
  return (
    <>
      <div className="gd-pick-row">
        <p>
          <strong>{nameOfPlayer(p, catalog)}</strong> <span className="muted">{champOf(p, catalog)}</span>
        </p>
        <div className="gd-picker" role="group" aria-label={t("game.pick")}>
          {players.map((x) => (
            <button
              key={x.puuid}
              type="button"
              className={x.teamId === 100 ? "blue" : "red"}
              aria-pressed={x.puuid === p.puuid}
              aria-label={`${nameOfPlayer(x, catalog)}, ${champOf(x, catalog)}`}
              onClick={() => setPicked(x.puuid)}
            >
              <span aria-hidden="true">
                <ChampFace p={x} catalog={catalog} size={30} />
              </span>
            </button>
          ))}
        </div>
      </div>
      <section className="gd-card">
        <h2>{t("game.buys.title")}</h2>
        <TimelineGate timeline={timeline} players={open.match.participants.length}>
          {(data) => <Purchases items={data.items[open.match.participants.indexOf(p)] ?? []} catalog={catalog} />}
        </TimelineGate>
      </section>
      <div className="gd-loadgrid">
        <section className="gd-card">
          <h2>{t("game.runes")}</h2>
          {p.perks.length > 0 ? (
            <div className="gd-runes">
              {[p.primaryStyle, p.secondaryStyle].map((id, at) => {
                const tree = catalog?.runeTrees?.find((s) => s.id === id);
                const taken = at === 0 ? p.perks.slice(0, 4) : p.perks.slice(4, 6);
                // Arbre secondaire : la première ligne (clés de voûte) ne se prend pas.
                const slots = tree ? tree.slots.slice(at) : taken.map((x) => [x]);
                return (
                  <div key={at} className="gd-tree">
                    <h3 className="label">{style(id)}</h3>
                    {slots.map((slot, i) => (
                      <ul key={i} className="gd-runerow">
                        {slot.map((x) => {
                          const name = nameOr(catalog?.runeNames, x);
                          return (
                            <li key={x} className={taken.includes(x) ? "on" : undefined} {...tip(runeTitle(catalog, x, name))}>
                              <Pic src={catalog?.runeIcons[x]} name={name} />
                              {taken.includes(x) && <span className="sr-only">{t("champpage.runeTaken", { name })}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    ))}
                  </div>
                );
              })}
              {p.statShards.length > 0 && (
                <div className="gd-shards">
                  <h3 className="label">{t("extstats.shards")}</h3>
                  <ul>
                    {p.statShards.map((id, i) => (
                      <li key={i}>{nameOr(catalog?.runeNames, id)}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className="muted">{t("game.noRunes")}</p>
          )}
        </section>
        <section className="gd-card">
          <h2>{t("game.spells")}</h2>
          <ul className="gd-list">
            {p.spells.map((id, i) => (
              <li key={i}>
                <Pic src={catalog?.spellIcons[id]} name={nameOr(catalog?.spellNames, id)} />
                <span aria-hidden="true">{nameOr(catalog?.spellNames, id)}</span>
              </li>
            ))}
          </ul>
        </section>
        {p.extras && (
          <>
            <section className="gd-card">
              <h2>{t("game.casts")}</h2>
              <ul className="gd-bars">
                {[...p.extras.spellCasts, ...p.extras.summonerCasts].map((n, i, all) => (
                  <li key={i}>
                    <span>{t(CASTS[i]!)}</span>
                    <span className="gd-bar" aria-hidden="true">
                      <span className="fill" style={{ "--v": n / Math.max(1, ...all) } as CSSProperties} />
                    </span>
                    <strong className="mono">{n}</strong>
                  </li>
                ))}
              </ul>
            </section>
            <section className="gd-card">
              <h2>{t("game.pings")}</h2>
              <ul className="gd-pings">
                {p.extras.pings.map((n, i) => (
                  <li key={i}>
                    <span>{t(PINGS[i]!)}</span>
                    <strong className="mono">{n}</strong>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
        <section className="gd-card">
          <h2>{t("game.finalItems")}</h2>
          <ul className="gd-list">
            {p.items.map((id, i) =>
              id ? (
                <li key={i}>
                  <Pic src={catalog?.itemIcons[id]} name={nameOr(catalog?.itemNames, id)} />
                  <span aria-hidden="true">{nameOr(catalog?.itemNames, id)}</span>
                </li>
              ) : null,
            )}
          </ul>
        </section>
      </div>
    </>
  );
}
