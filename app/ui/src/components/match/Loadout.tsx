import { useState } from "react";
import { nameOr } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { ordered, type OpenMatch } from "./match-data";
import { champOf, ChampFace, nameOfPlayer, Pic } from "./parts";

/** Runes, sorts et objets d'un des dix joueurs. */
export default function Loadout({ open, catalog }: { open: OpenMatch; catalog: Catalog | null }) {
  const players = ordered(open.match);
  const [picked, setPicked] = useState(open.puuid);
  const p = players.find((x) => x.puuid === picked) ?? players[0]!;
  const rune = (id: number) => (
    <li key={id}>
      <Pic src={catalog?.runeIcons[id]} name={nameOr(catalog?.runeNames, id)} />
      <span aria-hidden="true">{nameOr(catalog?.runeNames, id)}</span>
    </li>
  );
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
      <div className="gd-loadgrid">
        <section className="gd-card">
          <h2>{t("game.runes")}</h2>
          {p.perks.length > 0 ? (
            <div className="gd-runes">
              <div>
                <h3 className="label">{style(p.primaryStyle)}</h3>
                <ul>{p.perks.slice(0, 4).map(rune)}</ul>
              </div>
              <div>
                <h3 className="label">{style(p.secondaryStyle)}</h3>
                <ul>{p.perks.slice(4, 6).map(rune)}</ul>
                {p.statShards.length > 0 && (
                  <>
                    <h3 className="label">{t("extstats.shards")}</h3>
                    <ul>
                      {p.statShards.map((id, i) => (
                        <li key={i}>{nameOr(catalog?.runeNames, id)}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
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
