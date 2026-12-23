import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count, pct } from "../../format";
import type { BanSuggestion } from "../../generated/BanSuggestion";
import type { BanSuggestions } from "../../generated/BanSuggestions";
import type { Bracket } from "../../generated/Bracket";
import type { Catalog } from "../../generated/Catalog";
import type { Draft } from "../../generated/Draft";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import { LOCALE, t } from "../../i18n";
import { championName } from "../../profile-format";
import { isTransient, useRetry } from "../../retry";
import Art from "../home/dash/Art";
import { splashOf } from "../home/dash/dash-data";
import { unavailable } from "./Choice";
import SlowNote, { useSlow } from "./SlowNote";

/** Cartes proposées ; la liste du joueur passe devant et peut en ajouter. */
const CARDS = 8;
/** À partir de ce gain, le chiffre est mis en avant. */
const HOT = 0.01;

const signed = new Intl.NumberFormat(LOCALE, { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" });
const fold = (text: string) => text.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase(LOCALE);

interface Card {
  id: number;
  mine: boolean;
  stats: BanSuggestion | undefined;
}

/** Ma liste d'abord, puis les suggestions ; ni bannis, ni pris, ni visés par un allié. */
function cards(draft: Draft, banList: number[], entries: BanSuggestion[]): Card[] {
  const out = unavailable(draft);
  for (const p of draft.allies) if (p.championId !== 0) out.add(p.championId);
  const byId = new Map(entries.map((e) => [e.championId, e]));
  const mine = banList.filter((id) => !out.has(id));
  const others = entries.map((e) => e.championId).filter((id) => !out.has(id) && !mine.includes(id));
  return [...mine, ...others.slice(0, Math.max(0, CARDS - mine.length))].map((id) => ({ id, mine: mine.includes(id), stats: byId.get(id) }));
}

interface Props {
  draft: Draft;
  catalog: Catalog | null;
  lane: Role | null;
  tier: Bracket | null;
  max: Tier | null;
  banList: number[];
  query: string;
  /** Affiche la fiche : le ban se fait dans le client. */
  onOpen(championId: number, role?: Role): void;
}

export default function BanAdvice({ draft, catalog, lane, tier, max, banList, query, onOpen }: Props) {
  const bridge = useBridge();
  const [answer, setAnswer] = useState<{ key: string; data?: BanSuggestions; error?: unknown } | null>(null);
  const key = `${lane}:${tier}:${max}`;
  const current = answer?.key === key ? answer : null;
  const failed = current?.error !== undefined;
  const [tick, retry] = useRetry(!current ? "pending" : failed && isTransient(current.error) ? "transient" : "done");

  useEffect(() => {
    let alive = true;
    bridge
      .getBanSuggestions(lane ? [lane] : [], tier, max)
      .then((data) => alive && setAnswer({ key, data }))
      .catch((err: unknown) => {
        console.error("get_ban_suggestions", err);
        if (alive) setAnswer({ key, error: err });
      });
    return () => {
      alive = false;
    };
  }, [bridge, key, lane, tier, max, tick]);
  const slow = useSlow(!current);

  const name = (id: number) => championName(catalog, id, "");
  const all = cards(draft, banList, current?.data?.entries ?? []);
  const q = fold(query);
  // Chercher porte sur tout le jeu, pas seulement sur les cartes proposées.
  const out = unavailable(draft);
  const shown = q
    ? Object.keys(catalog?.championNames ?? {})
        .map(Number)
        .filter((id) => !out.has(id) && fold(name(id)).includes(q))
        .slice(0, CARDS)
        .map((id) => all.find((c) => c.id === id) ?? { id, mine: banList.includes(id), stats: current?.data?.entries.find((e) => e.championId === id) })
    : all;

  const note = !failed ? null : current.error === "not_found" ? (
    <p className="sx-none" role="status">
      {t("bans.unavailable")}
    </p>
  ) : (
    <SlowNote alert text={t(current.error === "unreachable" ? "counters.unreachable" : "bans.failed")} onRetry={retry} />
  );

  if (!current && all.length < 2 && !q)
    return (
      <>
        {slow && <SlowNote text={t("common.slow")} onRetry={retry} />}
        <div className="sx-skel-list" role="status" aria-label={t("common.loading")}>
          <span className="skel block" />
          <span className="skel block" />
          <span className="skel block" />
        </div>
      </>
    );
  // Règle Riot : plusieurs choix, sinon ce n'est pas un conseil. Une recherche, elle, répond ce qu'elle trouve.
  if (shown.length < (q ? 1 : 2))
    return (
      note ?? (
        <p className="sx-none" role="status">
          {t(q ? "choice.none" : "bans.none")}
        </p>
      )
    );
  return (
    <>
      {note}
      <p className="sx-adv-why">{t("bans.why")}</p>
      <ul className="sx-advice" aria-label={t("bans.list")}>
        {shown.map((c, i) => (
          <li key={c.id} data-rank={Math.min(i + 1, 5)}>
            <button type="button" onClick={() => onOpen(c.id, lane ?? undefined)}>
              <span className={c.stats && c.stats.gain >= HOT ? "sx-adv-gain hot" : "sx-adv-gain"}>{c.stats ? signed.format(c.stats.gain) : "—"}</span>
              <span className="sx-adv-art">
                <span aria-hidden="true">
                  <Art src={splashOf(catalog, c.id, "")} />
                </span>
                {c.mine && <span className="sx-adv-mine">{t("bans.mine")}</span>}
                <span className="sx-adv-name">{name(c.id)}</span>
              </span>
              {c.stats && (
                <span className="sx-adv-stats">
                  <span>{t("bans.winRate", { rate: pct(c.stats.winRate) })}</span>
                  <span>{t("bans.picked", { rate: pct(c.stats.pickRate) })}</span>
                  <span>{t("champpage.games", { n: count(c.stats.games) })}</span>
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
