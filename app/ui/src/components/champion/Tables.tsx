import { useState, type ReactNode } from "react";
import { count, nameOr, pct } from "../../format";
import type { Ability } from "../../generated/Ability";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { RankAverages } from "../../generated/RankAverages";
import type { Rated } from "../../generated/Rated";
import { numberFormat, t, type TKey } from "../../i18n";
import { tip } from "../../ui/Tips";
import { SHARD_ROWS } from "./BuildSection";
import { slotGames } from "../build/builds";
import { baselineNote, buildTone } from "../build/tone";
import { enough } from "./enough";
import { ItemIcon, Rune, SkillOrder, Spells } from "./Icons";

/** Colonnes d'une ligne d'objets. */
const COLUMNS = 9;

const share = (n: number, of: number) => (of > 0 ? pct(n / of) : "\u2014");
const rateClass = (winRate: number) => (winRate >= 0.5 ? "fx-wr up" : "fx-wr down");

/**
 * Une valeur, son taux de victoire et sa part, en colonne. `average` : des parties arrivées
 * au même nombre d'objets, qui se gagnent plus que les autres ; `null` si le serveur ne la dit pas.
 */
function Choice<T>({ row, games, average, children }: { row: Rated<T>; games: number; average?: number | null; children: ReactNode }) {
  const tone = average === undefined ? null : buildTone(row.winRate, row.games, average ?? undefined);
  const notes = [t("champpage.games", { n: count(row.games) }), average != null && baselineNote(tone, average)];
  return (
    <li>
      {children}
      <strong className={average === undefined ? rateClass(row.winRate) : `fx-wr ${tone ?? ""}`.trim()} {...tip(notes.filter(Boolean).join(" · "))}>
        <span className="sr-only">{t("fiche.colWin")} </span>
        {pct(row.winRate)}
      </strong>
      <small>
        <span className="sr-only">{t("fiche.colPick")} </span>
        {share(row.games, games)}
      </small>
      <span className="sr-only">{t("champpage.games", { n: count(row.games) })}</span>
    </li>
  );
}

function Box({ title, label = title, cls, children }: { title: string; label?: string; cls?: string; children: ReactNode }) {
  return (
    <section className={cls ? `fx-box ${cls}` : "fx-box"} aria-label={label}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Sorts, ordre des compétences, bottes, objets de départ : un bloc sans donnée n'est pas montré. */
export function Choices({ details, catalog, kit }: { details: ChampionDetails; catalog: Catalog | null; kit: readonly Ability[] }) {
  const games = details.games;
  const spells = enough(details.spells, games).slice(0, 6);
  // Beaucoup de parties n'ont pas leur ordre : la part se compte sur celles qui l'ont.
  const ordered = details.skillOrders.reduce((sum, r) => sum + r.games, 0);
  const orders = enough(details.skillOrders, ordered).slice(0, 2);
  const boots = enough(details.boots, games).slice(0, 6);
  const starts = enough(details.startItems, games).slice(0, 5);
  const icons = (ids: readonly number[]) => ids.map((id, i) => <ItemIcon key={`${id}-${i}`} id={id} catalog={catalog} />);
  return (
    <div className="fx-pairs">
      {spells.length > 0 && (
        <Box title={t("build.spells")}>
          <ul className="fx-choices">
            {spells.map((r) => (
              <Choice key={r.value.join()} row={r} games={games}>
                <span className="fx-stack">
                  <Spells ids={r.value} catalog={catalog} />
                </span>
              </Choice>
            ))}
          </ul>
        </Box>
      )}
      {orders.length > 0 && (
        <Box title={t("build.skills")}>
          <ul className="fx-choices orders">
            {orders.map((r) => (
              <Choice key={r.value.join()} row={r} games={ordered}>
                <SkillOrder order={r.value} kit={kit} label={r.value.join(" \u203a ")} />
              </Choice>
            ))}
          </ul>
        </Box>
      )}
      {boots.length > 0 && (
        <Box title={t("champpage.boots")}>
          <ul className="fx-choices">
            {boots.map((r) => (
              <Choice key={r.value} row={r} games={games}>
                <ItemIcon id={r.value} catalog={catalog} />
              </Choice>
            ))}
          </ul>
        </Box>
      )}
      {starts.length > 0 && (
        <Box title={t("fiche.startItems")}>
          <ul className="fx-choices">
            {starts.map((r) => (
              <Choice key={r.value.join()} row={r} games={games}>
                <span className="fx-stack">{icons(r.value)}</span>
              </Choice>
            ))}
          </ul>
        </Box>
      )}
    </div>
  );
}

const Labels = ({ title, legend = false }: { title: string; legend?: boolean }) => (
  <div className="fx-labels">
    <h3>{title}</h3>
    {legend && (
      <>
        <span aria-hidden="true">{t("fiche.colWin")}</span>
        <span aria-hidden="true">{t("fiche.colPick")}</span>
      </>
    )}
  </div>
);

/** « Objets » : les ensembles de 2 à 5, puis une ligne par emplacement. */
export function Objects({ details, catalog }: { details: ChampionDetails; catalog: Catalog | null }) {
  const [size, setSize] = useState(3);
  // Un ancien serveur n'a ni les ensembles de 4 ni ceux de 5.
  const sets: [number, readonly Rated<number[]>[]][] = [
    [2, details.itemPairs],
    [3, details.itemTriples],
    [4, details.itemQuads ?? []],
    [5, details.itemQuints ?? []],
  ];
  // Ni les parties trop courtes, ni celles gardées sans leurs 4e et 5e objets.
  const reached = (n: number) => slotGames(details, n - 1);
  const average = (n: number) => details.slotWinRates?.[n - 1] ?? null;
  const offered = sets.map(([n, rows]) => [n, enough(rows, reached(n)).slice(0, COLUMNS)] as const).filter(([, rows]) => rows.length > 0);
  const [shown, rows] = offered.find(([n]) => n === size) ?? offered[0] ?? [0, []];
  // La part d'un objet se compte sur les parties arrivées à ce rang.
  const slots = details.itemSlots.map((slot, i) => enough(slot, reached(i + 1)).slice(0, COLUMNS));
  if (offered.length === 0 && slots.every((s) => s.length === 0)) return null;
  return (
    <Box title={t("fiche.items")} cls="fx-objects">
      {offered.length > 0 && (
        <>
          <div className="fx-sizes" role="group" aria-label={t("champpage.itemSets")}>
            {offered.map(([n]) => (
              <button key={n} type="button" aria-pressed={shown === n} aria-label={t("champpage.nItems", { n })} onClick={() => setSize(n)}>
                {n}
              </button>
            ))}
          </div>
          <div className="fx-row">
            <Labels title={t("fiche.sets")} legend />
            <ul className="fx-choices items" aria-label={t("champpage.itemSets")}>
              {rows.map((r) => (
                <Choice key={r.value.join()} row={r} games={reached(shown)} average={average(shown)}>
                  <span className="fx-stack">
                    {r.value.map((id, i) => (
                      <ItemIcon key={`${id}-${i}`} id={id} catalog={catalog} />
                    ))}
                  </span>
                </Choice>
              ))}
            </ul>
          </div>
        </>
      )}
      {slots.map((slot, i) =>
        slot.length === 0 ? null : (
          <div key={i} className="fx-row framed">
            <Labels title={t("fiche.itemSlot", { n: i + 1 })} />
            <ul className="fx-choices items" aria-label={t("fiche.itemSlot", { n: i + 1 })}>
              {slot.map((r) => (
                <Choice key={r.value} row={r} games={reached(i + 1)} average={average(i + 1)}>
                  <ItemIcon id={r.value} catalog={catalog} />
                </Choice>
              ))}
            </ul>
          </div>
        ),
      )}
    </Box>
  );
}

/** Tous les arbres côte à côte : principal, secondaire puis fragments. */
export function AllRunes({ details, catalog }: { details: ChampionDetails; catalog: Catalog | null }) {
  const games = details.games;
  const trees = catalog?.runeTrees ?? [];
  if (trees.length === 0 || details.perks.length === 0) return null;
  // Un ancien serveur ne sépare pas les deux arbres : un seul bloc, toutes prises confondues.
  const split = (details.primaryPerks ?? []).length > 0;
  const by = (rows: readonly Rated<number>[]) => new Map(rows.map((p) => [p.value, p]));
  const rune = (id: number, r: Rated<number> | undefined) => {
    const taken = !!r && r.games * 4 > games;
    return (
      <span key={id} className={taken ? "fx-pct on" : "fx-pct"}>
        <Rune id={id} catalog={catalog} on={taken} />
        <strong className={r ? rateClass(r.winRate) : "fx-wr"} {...tip(r && `${t("fiche.colWin")} ${pct(r.winRate)} \u00b7 ${t("champpage.games", { n: count(r.games) })}`)}>
          {r ? tight.format(r.winRate * 100) : "\u2014"}
        </strong>
        <small>{games > 0 ? tight.format(((r?.games ?? 0) * 100) / games) : "\u2014"}</small>
      </span>
    );
  };
  const block = (perks: Map<number, Rated<number>>, from: number, label: string) => (
    <div className="fx-runegrid" role="group" aria-label={label}>
      {trees.map((tree) => (
        <div key={tree.id} className="fx-tree" role="group" aria-label={nameOr(catalog?.runeNames, tree.id)}>
          {tree.slots.slice(from).map((slot, i) => (
            <div className="cp-rune-row" key={i}>
              {slot.map((id) => rune(id, perks.get(id)))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
  return (
    <Box title={t("runes.title")} label={t("champpage.allRunes")} cls="fx-allrunes">
      {split ? (
        <>
          {block(by(details.primaryPerks), 0, t("fiche.primaryTree"))}
          {block(by(details.secondaryPerks), 1, t("fiche.secondaryTree"))}
        </>
      ) : (
        block(by(details.perks), 0, t("champpage.allRunes"))
      )}
      <div className="fx-runegrid shards">
        {details.shards.map((row, i) => {
          const shards = by(row);
          return (
            <div className="cp-rune-row" role="group" key={i} aria-label={t("champpage.shardRow", { n: i + 1 })}>
              {(SHARD_ROWS[i] ?? []).map((id) => rune(id, shards.get(id)))}
            </div>
          );
        })}
      </div>
    </Box>
  );
}

const one = numberFormat({ maximumFractionDigits: 1 });
/** Dans la grille des runes, des pourcentages sans le signe : la place manque. */
const tight = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = numberFormat({ maximumFractionDigits: 2 });

/** « Stats » : un chiffre sans donnée n'a pas de ligne. */
export function Figures({ details, averages }: { details: ChampionDetails | null | undefined; averages: RankAverages | null | undefined }) {
  const f = details?.figures;
  const a = averages && averages.games > 0 ? averages : null;
  const num = (v: number | null | undefined, write: (v: number) => string) => (v == null ? null : write(v));
  const whole = (v: number) => count(Math.round(v));
  // Seulement ce qui se compare à sa propre partie.
  const groups: [TKey, string | null][][] = [
    [
      ["fiche.cs15", num(f?.cs15, one.format)],
      ["fiche.gold15", num(f?.gold15, whole)],
      ["fiche.xp15", num(f?.xp15, whole)],
    ],
    [
      ["fiche.kda", a ? [a.kills, a.deaths, a.assists].map((v) => one.format(v)).join(" / ") : null],
      ["fiche.kp", num(f?.killParticipation, pct)],
    ],
    [
      ["fiche.damageMin", num(a?.damagePerMin, whole)],
      ["fiche.damageShare", num(f?.damageShare, pct)],
    ],
    [
      ["champpage.cs", num(a?.csPerMin, one.format)],
      ["champpage.goldMin", num(a?.goldPerMin, whole)],
      ["fiche.visionMin", num(a?.visionPerMin, two.format)],
    ],
  ];
  const known = groups.map((g) => g.filter((row): row is [TKey, string] => row[1] !== null)).filter((g) => g.length > 0);
  if (known.length === 0) return null;
  return (
    <Box title={t("champpage.averages")} label={t("champpage.averages")}>
      {known.map((group, i) => (
        <dl key={i} className="fx-stats">
          {group.map(([key, value]) => (
            <div key={key}>
              <dt>{t(key)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ))}
    </Box>
  );
}
