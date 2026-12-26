import { usePresence } from "../../ui/presence";
import { useRef, useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct, ROLE_LABEL, patchName } from "../../format";
import type { Bracket } from "../../generated/Bracket";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionDetails } from "../../generated/ChampionDetails";
import type { ChampionStats } from "../../generated/ChampionStats";
import type { MatchupsResponse } from "../../generated/MatchupsResponse";
import type { RankAverages } from "../../generated/RankAverages";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import type { TierListResponse } from "../../generated/TierListResponse";
import { t, numberFormat } from "../../i18n";
import { useScene } from "../../scene/store";
import Versus, { type VersusSide } from "../../scene/Versus";
import { sameItems } from "../build/builds";
import { championName } from "../../profile-format";
import { Items, Rune, Spells } from "../champion/Icons";
import { centeredOf } from "../home/dash/dash-data";
import ChampionPicker from "../matchups/ChampionPicker";
import EmptyBox from "../page/EmptyBox";
import { RANK_OPTIONS } from "../rank-options";
import Select from "../Select";
import CompareTable, { type Cell, type CompareRow } from "./CompareTable";
import { useFetched } from "./useFetched";

export interface Pick {
  id: number;
  role: Role | null;
}
export type Picks = [Pick | null, Pick | null];

const SLOTS = ["A", "B"] as const;
const one = numberFormat({ maximumFractionDigits: 1 });
const two = numberFormat({ maximumFractionDigits: 2 });
const DASH: Cell = { value: null, text: null };

interface Props {
  catalog: Catalog | null;
  bracket: Bracket | null;
  bracketMax: Tier | null;
  picks: Picks;
  onPicks(picks: Picks): void;
}

/** Les demandes d'un côté ; rien sans champion ni voie. */
function useSide(pick: Pick | null, role: Role | null, ready: boolean, tier: Bracket | null, max: Tier | null) {
  const bridge = useBridge();
  const on = ready && pick && role ? { id: pick.id, role } : null;
  const key = `${on?.id}/${on?.role}/${tier}/${max}`;
  const averages = useFetched<RankAverages>(on && (() => bridge.getChampionAverages(on.id, on.role, tier, max)), key);
  const details = useFetched<ChampionDetails>(on && (() => bridge.getChampionDetails(on.id, on.role, tier, max)), key);
  const stats = useFetched<ChampionStats>(on && (() => bridge.getChampionStats(on.id, on.role, tier, max)), key);
  return { averages, details, stats };
}

export default function Champions({ catalog, bracket, bracketMax, picks, onPicks }: Props) {
  const bridge = useBridge();
  const [chosen, setChosen] = useState<Bracket | null>(null);
  const [picking, setPicking] = useState<0 | 1 | null>(null);
  const [attempt, setAttempt] = useState(0);
  const picker = usePresence(picking);
  const faces = useRef<(HTMLButtonElement | null)[]>([]);
  const tier = chosen ?? bracket;
  const max = chosen ? null : bracketMax;
  const [a, b] = picks;
  const any = a !== null || b !== null;
  const list = useFetched<TierListResponse>(any && tier ? () => bridge.getTierlist(null, tier, max, null, true) : null, `${tier}/${max}/${attempt}`);
  const entriesOf = (pick: Pick | null) => (pick && list.data ? list.data.entries.filter((e) => e.championId === pick.id).sort((x, y) => y.games - x.games) : []);
  const roleOf = (pick: Pick | null): Role | null => pick?.role ?? entriesOf(pick)[0]?.role ?? null;
  const both = a !== null && b !== null;
  const roleA = roleOf(a);
  const roleB = roleOf(b);
  const sideA = useSide(a, roleA, both, tier, max);
  const sideB = useSide(b, roleB, both, tier, max);
  const sameLane = both && a.id !== b.id && roleA !== null && roleA === roleB;
  const duels = useFetched<MatchupsResponse>(sameLane ? () => bridge.getChampionMatchups(a.id, roleA, tier, max, true) : null, `${a?.id}/${b?.id}/${roleA}/${tier}/${max}`);

  const nameOf = (pick: Pick | null) => (pick ? championName(catalog, pick.id, "") : t("champion.aria"));
  const names: [string, string] = [nameOf(a), nameOf(b)];
  const sides = [sideA, sideB] as const;
  const entry = (pick: Pick | null, role: Role | null) => entriesOf(pick).find((e) => e.role === role);
  const entries = [entry(a, roleA), entry(b, roleB)] as const;

  const row = (id: string, label: string, cell: (i: 0 | 1) => Cell, better?: "high" | "low"): CompareRow => ({ id, label, cells: [cell(0), cell(1)], better });
  const fromEntry = (f: (e: NonNullable<(typeof entries)[0]>) => Cell) => (i: 0 | 1) => (entries[i] ? f(entries[i]) : DASH);
  const share = (value: number): Cell => ({ value, text: pct(value) });
  const figures = [
    row("grade", t("tierlist.col.grade"), fromEntry((e) => ({ value: null, text: e.grade }))),
    row("wr", t("tierlist.col.winRate"), fromEntry((e) => share(e.winRate)), "high"),
    row("pick", t("tierlist.col.pickRate"), fromEntry((e) => share(e.pickRate))),
    row("ban", t("champpage.banRate"), fromEntry((e) => share(e.banRate))),
    row("games", t("champpage.sample"), fromEntry((e) => ({ value: e.games, text: count(e.games) }))),
  ];
  const avg = (f: (d: RankAverages) => number, fmt = one) => (i: 0 | 1) => {
    const d = sides[i].averages.data;
    return d ? { value: f(d), text: fmt.format(f(d)) } : DASH;
  };
  const averages = [
    row("kills", t("compare.stat.kills"), avg((d) => d.kills), "high"),
    row("deaths", t("compare.stat.deaths"), avg((d) => d.deaths), "low"),
    row("assists", t("compare.stat.assists"), avg((d) => d.assists), "high"),
    row("cs", t("compare.stat.csMin"), avg((d) => d.csPerMin), "high"),
    row("gold", t("compare.stat.goldMin"), avg((d) => d.goldPerMin), "high"),
    row("damage", t("compare.stat.damageMin"), avg((d) => d.damagePerMin), "high"),
    row("taken", t("compare.stat.takenMin"), avg((d) => d.damageTakenPerMin)),
    row("vision", t("compare.stat.visionMin"), avg((d) => d.visionPerMin, two), "high"),
    row("sample", t("champpage.sample"), (i) => {
      const d = sides[i].averages.data;
      if (!d) return DASH;
      const note = [t("champpage.patchChip", { patch: patchName(d.patch) }), ...(d.lowData ? [t("compare.lowData")] : [])].join(" · ");
      return { value: d.games, text: count(d.games), note };
    }),
  ];
  const starts = [...new Set(sides.flatMap((s) => s.details.data?.byDuration.map((p) => p.fromMin) ?? []))].sort((x, y) => x - y);
  const durations = starts.map((from) =>
    row(
      `d${from}`,
      t("compare.fromMin", { n: from }),
      (i) => {
        const p = sides[i].details.data?.byDuration.find((x) => x.fromMin === from);
        return p ? { value: p.winRate, text: pct(p.winRate), note: t("champpage.games", { n: count(p.games) }) } : DASH;
      },
      "high",
    ),
  );
  const note = (r: { games: number; winRate: number }) => `${pct(r.winRate)} · ${t("champpage.games", { n: count(r.games) })}`;
  const stat = (f: (s: ChampionStats) => Cell) => (i: 0 | 1) => {
    const s = sides[i].stats.data;
    return s ? f(s) : DASH;
  };
  // Le build par défaut porte les chiffres « rune clé + premier objet » : ni ceux de la rune, ni ceux des trois objets.
  const ofRune = (i: 0 | 1, id: number | undefined) => {
    const d = sides[i].details.data;
    return (d?.primaryPerks?.length ? d.primaryPerks : d?.perks)?.find((p) => p.value === id);
  };
  const ofCore = (s: ChampionStats) => s.coreVariants?.find((v) => sameItems(v.value, s.coreItems.value));
  const noted = (r: { games: number; winRate: number } | undefined) => (r ? { note: note(r) } : {});
  const build = [
    row("keystone", t("compare.build.keystone"), (i) => stat((s) => ({ value: null, text: <Rune id={s.runes.value.perkIds[0] ?? 0} catalog={catalog} on />, ...noted(ofRune(i, s.runes.value.perkIds[0])) }))(i)),
    row("spells", t("compare.build.spells"), stat((s) => ({ value: null, text: <Spells ids={s.spells.value} catalog={catalog} />, note: note(s.spells) }))),
    row("core", t("compare.build.core"), stat((s) => ({ value: null, text: <Items ids={s.coreItems.value} catalog={catalog} arrows />, ...noted(ofCore(s)) }))),
  ];

  const duel = duels.data?.matchups.find((m) => m.opponentId === b?.id);
  const hasStats = sides.some((s) => s.stats.data);
  const someFailed = sides.some((s) => s.averages.failed || s.details.failed || s.stats.failed) || duels.failed;

  const side = (i: 0 | 1): VersusSide => {
    const pick = picks[i];
    const roles = entriesOf(pick);
    const role = roleOf(pick);
    return {
      art: pick && centeredOf(catalog, pick.id, ""),
      name: names[i],
      pick: {
        ref: (el) => {
          faces.current[i] = el;
        },
        label: t("compare.champion.button", { slot: SLOTS[i], name: pick ? names[i] : t("compare.champion.none") }),
        onClick: () => setPicking(i),
      },
      sub: pick && role && roles.length > 0 && (
        <Select<Role>
          label={t("compare.champion.role", { slot: SLOTS[i] })}
          value={role}
          onChange={(v) => onPicks(picks.map((p, k) => (k === i && p ? { ...p, role: v } : p)) as Picks)}
          options={roles.map((e) => ({ value: e.role, label: ROLE_LABEL[e.role] }))}
        />
      ),
    };
  };
  const shownArt = a ?? b;
  useScene(shownArt && centeredOf(catalog, shownArt.id, ""), "veil");

  return (
    <>
      <Versus sides={[side(0), side(1)]}>
        {duel ? (
          <p className="cmp-duel" role="status">
            <span className="sr-only">
              {t("compare.duel", { a: names[0], b: names[1], role: ROLE_LABEL[roleA!], winRate: pct(duel.winRate), n: count(duel.games) })}
            </span>
            <strong aria-hidden="true">{pct(duel.winRate)}</strong>
            <span aria-hidden="true">{names[0]}</span>
            <small aria-hidden="true">{t("champpage.games", { n: count(duel.games) })}</small>
          </p>
        ) : (
          <span className="vs-word" aria-hidden="true">
            vs
          </span>
        )}
      </Versus>
      {any && (
        <div className="cmp-filters">
          <div className="tl-select">
            <Select<Bracket | ""> label={t("tierlist.bracket")} value={tier ?? ""} onChange={(v) => v && setChosen(v)} options={RANK_OPTIONS} />
          </div>
          {list.data && <span className="cp-patch">{t("champpage.patchChip", { patch: patchName(list.data.patch) })}</span>}
        </div>
      )}

      {!both ? null : list.failed ? (
        <EmptyBox>
          <p role="alert">{t("compare.failed")}</p>
          <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
            {t("common.retry")}
          </button>
        </EmptyBox>
      ) : list.data === undefined ? (
        <p className="muted" role="status">
          {t("compare.loading")}
        </p>
      ) : (
        <>
          {someFailed && (
            <p className="muted" role="alert">
              {t("compare.partial")}
            </p>
          )}
          {sameLane && duels.data !== undefined && !duel && (
            <p className="muted" role="status">
              {t("compare.noDuel")}
            </p>
          )}
          <div className="cmp-grid">
          <CompareTable label={t("compare.figures")} names={names} rows={figures} />
          <CompareTable label={t("compare.averages")} names={names} rows={averages} />
          {durations.length > 0 && <CompareTable label={t("champpage.byDuration")} names={names} rows={durations} />}
          {hasStats && <CompareTable label={t("compare.build")} names={names} rows={build} />}
          </div>
        </>
      )}

      {picker.shown !== null && (
        <ChampionPicker
          closing={picker.closing}
          title={t("compare.champion.pick", { slot: SLOTS[picker.shown] })}
          catalog={catalog}
          exclude={null}
          onClose={() => setPicking(null)}
          onPick={(id) => {
            onPicks(picks.map((p, k) => (k === picker.shown ? { id, role: null } : p)) as Picks);
            // Le bouton du bloc vide disparaît : le focus va à la case remplie.
            faces.current[picker.shown!]?.focus();
            setPicking(null);
          }}
        />
      )}
    </>
  );
}
