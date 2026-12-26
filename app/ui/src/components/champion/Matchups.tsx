import { useState } from "react";
import { count, toned } from "../../format";
import { tip } from "../../ui/Tips";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionSynergies } from "../../generated/ChampionSynergies";
import type { CounterStep } from "../../generated/CounterStep";
import type { MatchupsResponse } from "../../generated/MatchupsResponse";
import { t, type TKey, LOCALE, numberFormat, plural } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import Art from "../home/dash/Art";
import { portraitOf } from "../home/dash/dash-data";

const signed = numberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" });
/** Écart à l'équilibre, en points : 0,56 → « +6,0 pt ». */
export const edge = (winRate: number): string => t("uxmeta.points", { n: signed.format((winRate - 0.5) * 100).replace("-", "\u2212") });

/** Aucun duel assez joué pour être montré. Sans partie dans la tranche (réponse élargie), pas de « 0 parties ». */
export const tooFew = (games: number): string =>
  games === 0 ? t("matchups.noneReaches") : t(plural(games) ? "matchups.tooFew" : "matchups.tooFewOne", { n: count(games) });

/** Seuils sur le taux de victoire : HPL ne connaît pas le résultat de la voie. */
export const FAVORABLE_FROM = 0.52;
export const UNFAVORABLE_TO = 0.48;
export const VERDICT_MIN_GAMES = 50;

export type Verdict = "favorable" | "even" | "unfavorable";

export function verdict(winRate: number, games: number): Verdict | null {
  if (games < VERDICT_MIN_GAMES) return null;
  return winRate >= FAVORABLE_FROM ? "favorable" : winRate <= UNFAVORABLE_TO ? "unfavorable" : "even";
}

const VERDICT: Record<Verdict, TKey> = {
  favorable: "champpage.verdict.favorable",
  even: "champpage.verdict.even",
  unfavorable: "champpage.verdict.unfavorable",
};

/**
 * Étape d'un duel élargi, à écrire à côté de ses chiffres ; `null` quand il
 * porte sur ce que les filtres affichent. « Tous rangs » choisi, la première
 * étape n'élargit rien.
 */
export function stepNote(step: CounterStep | undefined, allRanks: boolean): string | null {
  if (step === "twoPatches") return t("counters.stepTwoPatches");
  return step === "allRanks" && !allRanks ? t("counters.stepAllRanks") : null;
}

/** La sélection de rangs de la réponse est-elle déjà « tous rangs » ? */
export const isAllRanks = (d: MatchupsResponse): boolean => d.bracket === "ALL" && !d.bracketMax;

interface Card {
  step?: CounterStep;
  id: number;
  games: number;
  winRate: number;
}

interface Props {
  /** `undefined` : en cours ; `null` : aucune donnée. */
  duels: MatchupsResponse | null | undefined;
  synergies: ChampionSynergies | null | undefined;
  /** Les duels manquent à cause d'une panne, pas faute de parties. */
  failed?: boolean;
  catalog: Catalog | null;
  onChampion(id: number): void;
}

function Pill({ rate, games }: { rate: number; games: number }) {
  const v = verdict(rate, games);
  return v ? <span className={`cp-verdict ${v}`}>{t(VERDICT[v])}</span> : <span className="cp-verdict none" aria-hidden="true">{"\u00a0"}</span>;
}

/** « Bon contre / Mauvais contre » (et les synergies), en cartes illustrées. */
export default function Matchups({ duels, synergies, failed = false, catalog, onChampion}: Props) {
  const [mode, setMode] = useState<"duels" | "allies">("duels");
  const [full, setFull] = useState(false);
  const [query, setQuery] = useState("");
  const allies = mode === "allies";
  const toCard = (id: number, games: number, winRate: number, step?: CounterStep): Card => ({ id, games, winRate, step });
  const note = (c: Card) => (duels && !allies ? stepNote(c.step, isAllRanks(duels)) : null);
  const all: Card[] = allies
    ? (synergies?.partners ?? []).map((p) => toCard(p.championId, p.games, p.winRate))
    : (duels?.matchups ?? []).map((m) => toCard(m.opponentId, m.games, m.winRate, m.step));
  const needle = query.trim().toLocaleLowerCase(LOCALE);
  const match = (c: Card) => championName(catalog, c.id, "").toLocaleLowerCase(LOCALE).includes(needle);
  // Un duel équilibré n'est ni « bon contre » ni « mauvais contre » : il reste dans la liste complète.
  const side = (rows: readonly MatchupsResponse["best"][number][] = []) =>
    rows.map((m) => toCard(m.opponentId, m.games, m.winRate, m.step)).filter((c) => verdict(c.winRate, c.games) !== "even");
  // Le serveur choisit les cinq plus sûrs ; affichés du plus fort au moins fort, comme le chiffre qu'on lit.
  const ranked = (rows: Card[], dir: 1 | -1) => [...rows].sort((a, b) => dir * (b.winRate - a.winRate));
  const good = ranked((allies ? all.filter((c) => c.winRate > 0.5) : side(duels?.best)).filter(match).slice(0, 5), 1);
  const bad = ranked((allies ? all.filter((c) => c.winRate < 0.5).reverse() : side(duels?.worst)).filter(match).slice(0, 5), -1);
  const empty = all.length === 0 && good.length === 0 && bad.length === 0;

  const card = (c: Card) => {
    const who = championName(catalog, c.id, "");
    return (
      <li key={c.id}>
        <button type="button" {...tip([who, note(c)].filter(Boolean).join(" · "))} onClick={() => onChampion(c.id)}>
          <span className="cp-art" aria-hidden="true">
            <Art src={portraitOf(catalog, c.id, "")} />
            {!championImage(catalog, c.id, "") && <span aria-hidden="true" />}
            <span className={!toned(c.games) ? "cp-edge" : c.winRate >= 0.5 ? "cp-edge up" : "cp-edge down"}>{edge(c.winRate)}</span>
            <small>{[t("champpage.games", { n: count(c.games) }), note(c)].filter(Boolean).join(" · ")}</small>
            <strong className="cp-who">{who}</strong>
          </span>
          <span className="sr-only">
            {who} {edge(c.winRate)} {t("champpage.games", { n: count(c.games) })} {note(c)}
          </span>
          {!allies && <Pill rate={c.winRate} games={c.games} />}
        </button>
      </li>
    );
  };
  const cards = (label: TKey, rows: Card[], cls: string, none?: TKey) =>
    none && rows.length === 0 ? (
      <p className="muted">{t(none)}</p>
    ) : (
      <ul className={`cp-cards ${cls}`} aria-label={t(label)}>
        {rows.map(card)}
        {/* Les places manquantes restent : les cartes gardent leur colonne. */}
        {cls !== "all" && Array.from({ length: Math.max(0, 5 - rows.length) }, (_, i) => <li key={`empty-${i}`} className="empty" aria-hidden="true" />)}
      </ul>
    );
  const pick = (next: "duels" | "allies") => {
    setMode(next);
    setFull(false);
  };
  const why = t("champpage.verdict.why", { good: Math.round(FAVORABLE_FROM * 100), bad: Math.round(UNFAVORABLE_TO * 100), n: VERDICT_MIN_GAMES });

  return (
    <section className="cp-matchups" aria-label={t("champpage.duels")}>
      <header>
        <h2 className="sr-only">{t(allies ? "champpage.synergies" : "champpage.duels")}</h2>
        <div className="pills" role="group" aria-label={t("champpage.view")}>
          <button type="button" aria-pressed={!allies} {...tip(why)} onClick={() => pick("duels")}>
            {t("champpage.duels")}
          </button>
          <button type="button" aria-pressed={allies} onClick={() => pick("allies")}>
            {t("champpage.synergies")}
          </button>
        </div>
        <label className="cp-find">
          <span className="sr-only">{t("tierlist.searchPlaceholder")}</span>
          <input type="search" value={query} placeholder={t("tierlist.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </header>
      {(allies ? synergies : duels) === undefined ? (
        <p className="muted" role="status">
          {t("champpage.loading")}
        </p>
      ) : empty ? (
        <p className="muted">{allies ? t("champpage.noSynergies") : duels ? tooFew(duels.games) : t(failed ? "matchups.failed" : "champpage.noDuels")}</p>
      ) : full ? (
        <>
          <div className="cp-carousel">{cards(allies ? "champpage.allAllies" : "champpage.allDuels", all.filter(match), "all")}</div>
          <button type="button" className="cp-all wide" onClick={() => setFull(false)}>
            {t("champpage.shortList")}
          </button>
        </>
      ) : (
        <div className="cp-sides">
          <div>
            <h3 className="up">{t(allies ? "champpage.goodWith" : "champpage.goodAgainst")}</h3>
            {cards(allies ? "champpage.goodWith" : "champpage.goodAgainst", good, "good", allies ? "champpage.noGoodAlly" : "champpage.noGood")}
          </div>
          <button type="button" className="cp-all" onClick={() => setFull(true)}>
            <span aria-hidden="true">+</span>
            {t("champpage.fullList")}
          </button>
          <div>
            <h3 className="down">{t(allies ? "champpage.badWith" : "champpage.badAgainst")}</h3>
            {cards(allies ? "champpage.badWith" : "champpage.badAgainst", bad, "bad", allies ? "champpage.noBadAlly" : "champpage.noBad")}
          </div>
        </div>
      )}
    </section>
  );
}
