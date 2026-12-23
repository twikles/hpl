import { useState, type ReactNode } from "react";
import { count, nameOr, pct } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { RankAverages } from "../../generated/RankAverages";
import type { Rated } from "../../generated/Rated";
import { t, type TKey, numberFormat } from "../../i18n";
import { Items, Rune, Spells } from "./Icons";

/** Sous ce nombre de parties, la ligne est grisée. */
const THIN = 10;

interface TableProps<T> {
  title: string;
  rows: readonly Rated<T>[];
  games: number;
  render(value: T): ReactNode;
}

function RatedTable<T>({ title, rows, games, render }: TableProps<T>) {
  return (
    <table className="cp-table" aria-label={title}>
      <thead>
        <tr>
          <th scope="col">{title}</th>
          <th scope="col">{t("champpage.winRate")}</th>
          <th scope="col">{t("champpage.pickRate")}</th>
          <th scope="col">{t("champpage.sample")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className={r.games < THIN ? "thin" : undefined}>
            <td>{render(r.value)}</td>
            <td>{pct(r.winRate)}</td>
            <td>{games > 0 ? pct(r.games / games) : "\u2014"}</td>
            <td>{count(r.games)}</td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={4} className="muted">
              {t("champpage.noRows")}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

const SLOTS: readonly TKey[] = ["champpage.item1", "champpage.item2", "champpage.item3", "champpage.item4", "champpage.item5"];

/** Colonne gauche : sorts, compétences, bottes, départ et ensembles d'objets. */
export function Tables({ details, catalog }: { details: ChampionDetails; catalog: Catalog | null }) {
  const [size, setSize] = useState<2 | 3>(2);
  const games = details.games;
  const items = (ids: number[]) => <Items ids={ids} catalog={catalog} arrows />;
  const one = (id: number) => <Items ids={[id]} catalog={catalog} />;

  return (
    <>
      <div className="cp-small">
        <RatedTable title={t("build.spells")} rows={details.spells} games={games} render={(v) => <Spells ids={v} catalog={catalog} />} />
        <RatedTable title={t("champpage.skillOrder")} rows={details.skillOrders} games={games} render={(v) => <span className="cp-order">{v.join(" \u203a ")}</span>} />
        <RatedTable title={t("champpage.boots")} rows={details.boots} games={games} render={one} />
        <RatedTable title={t("build.start")} rows={details.startItems} games={games} render={(v) => <Items ids={v} catalog={catalog} />} />
      </div>
      <div className="cp-toggle" role="group" aria-label={t("champpage.itemSets")}>
        {([2, 3] as const).map((n) => (
          <button key={n} type="button" aria-pressed={size === n} onClick={() => setSize(n)}>
            {t("champpage.nItems", { n })}
          </button>
        ))}
      </div>
      <RatedTable title={t("champpage.itemSets")} rows={size === 2 ? details.itemPairs : details.itemTriples} games={games} render={items} />
    </>
  );
}

/** Les objets de chaque emplacement, une colonne par emplacement. */
export function SlotItems({ details, catalog }: { details: ChampionDetails; catalog: Catalog | null }) {
  const games = details.games;
  return (
    <section className="cp-box" aria-label={t("champpage.slots")}>
      <h2>{t("champpage.slots")}</h2>
      <div className="cp-slots">
        {SLOTS.slice(0, Math.max(3, details.itemSlots.filter((s) => s.length > 0).length)).map((key, i) => (
          <div key={key} role="group" aria-label={t(key)}>
            <h3>{t(key)}</h3>
            <ul>
              {(details.itemSlots[i] ?? []).map((r) => (
                <li key={r.value} className={r.games < THIN ? "thin" : undefined}>
                  <Items ids={[r.value]} catalog={catalog} />
                  <strong>{t("champpage.runeWins", { rate: pct(r.winRate) })}</strong>
                  <small>{t("champpage.picked", { rate: games > 0 ? pct(r.games / games) : "\u2014" })}</small>
                  <small>{t("champpage.games", { n: count(r.games) })}</small>
                </li>
              ))}
            </ul>
            {(details.itemSlots[i] ?? []).length === 0 && <p className="muted">{t("champpage.noRows")}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Toutes les runes et les fragments, avec leur part des parties et leur winrate. */
export function AllRunes({ details, catalog }: { details: ChampionDetails; catalog: Catalog | null }) {
  const games = details.games;
  const share = new Map(details.perks.map((p) => [p.value, p]));
  const percent = (r: Rated<number> | undefined) => (r && games > 0 ? pct(r.games / games) : pct(0));
  return (
    <section className="cp-box">
      <h2>{t("champpage.allRunes")}</h2>
      <div className="cp-runegrid">
        {(catalog?.runeTrees ?? []).map((tree) => (
          <div key={tree.id} className="cp-tree" role="group" aria-label={nameOr(catalog?.runeNames, tree.id)}>
            <Rune id={tree.id} catalog={catalog} on />
            {tree.slots.map((slot, i) => (
              <div className="cp-rune-row" key={i}>
                {slot.map((id) => (
                  <span key={id} className="cp-pct">
                    <Rune id={id} catalog={catalog} on={(share.get(id)?.games ?? 0) * 4 > games} />
                    <small>{percent(share.get(id))}</small>
                    {(share.get(id)?.games ?? 0) > 0 && <small className="cp-runewr">{t("champpage.runeWins", { rate: pct(share.get(id)!.winRate) })}</small>}
                  </span>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="cp-shards">
        {details.shards.map((row, i) => (
          <ul key={i} aria-label={t("champpage.shardRow", { n: i + 1 })}>
            {row.map((s) => (
              <li key={s.value}>
                <span>{nameOr(catalog?.runeNames, s.value)}</span> <small>{percent(s)}</small>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </section>
  );
}

const one = numberFormat({ maximumFractionDigits: 1 });

/** Moyennes par partie du champion dans la tranche. */
export function Averages({ data }: { data: RankAverages }) {
  const minutes = data.durationS / 60;
  const rows: [TKey, string][] = [
    ["champpage.kda", `${one.format(data.kills)} / ${one.format(data.deaths)} / ${one.format(data.assists)}`],
    ["champpage.cs", one.format(data.csPerMin)],
    ["champpage.goldMin", count(Math.round(data.goldPerMin))],
    ["champpage.damage", count(Math.round(data.damagePerMin * minutes))],
    ["champpage.taken", count(Math.round(data.damageTakenPerMin * minutes))],
    ["champpage.vision", one.format(data.visionPerMin * minutes)],
  ];
  return (
    <section className="cp-box">
      <h2>{t("champpage.averages")}</h2>
      <dl className="cp-avg">
        {rows.map(([key, value]) => (
          <div key={key}>
            <dt>{t(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">{t("champpage.games", { n: count(data.games) })}</p>
    </section>
  );
}
