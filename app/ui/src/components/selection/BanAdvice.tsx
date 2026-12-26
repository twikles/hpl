import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { BanSuggestion } from "../../generated/BanSuggestion";
import type { BanSuggestions } from "../../generated/BanSuggestions";
import type { Bracket } from "../../generated/Bracket";
import type { Catalog } from "../../generated/Catalog";
import type { Draft } from "../../generated/Draft";
import type { Role } from "../../generated/Role";
import type { Tier } from "../../generated/Tier";
import { pct, pct0 } from "../../format";
import { LOCALE, t } from "../../i18n";
import { championName } from "../../profile-format";
import { isTransient, useRetry } from "../../retry";
import Art from "../home/dash/Art";
import { portraitOf } from "../home/dash/dash-data";
import { unavailable } from "./Choice";
import SlowNote, { useSlow } from "./SlowNote";

/** Cartes proposées ; la liste du joueur passe devant et peut en ajouter. */
const CARDS = 5;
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
        .slice(0, 2 * CARDS)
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
      {/* La phrase explique les suggestions : pas une recherche, ni ma liste sans chiffres. */}
      {!q && shown.some((c) => c.stats) && shown.every((c) => !c.stats || c.stats.winRate > 0.5) && <p className="pk-why">{t("pick.banWhy")}</p>}
      <ul className="pk-bans" aria-label={t("bans.list")}>
        {shown.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c.id, lane ?? undefined)}>
              <Art src={portraitOf(catalog, c.id, "")} />
              {c.mine && <em>{t("bans.mine")}</em>}
              <strong>{name(c.id)}</strong>
              {c.stats ? (
                <>
                  <span className="sr-only">{t("pick.presenceFull", { name: name(c.id), wins: pct(c.stats.winRate), rate: pct0(c.stats.pickRate) })}</span>
                  <span className="pk-fig" aria-hidden="true">
                    {t("pick.wins")} <b>{pct(c.stats.winRate)}</b>
                  </span>
                  <span className="pk-fig" aria-hidden="true">
                    {t("pick.presence")} <b>{pct0(c.stats.pickRate)}</b>
                  </span>
                </>
              ) : (
                <span className="pk-fig">{t("pick.noStats")}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
