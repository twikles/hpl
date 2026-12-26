import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import { count } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { Bracket } from "../../generated/Bracket";
import type { Tier } from "../../generated/Tier";
import { t } from "../../i18n";
import { championName } from "../../profile-format";
import Art from "../home/dash/Art";
import { centeredOf } from "../home/dash/dash-data";
import EmptyBox from "../page/EmptyBox";

/** Champions les plus joués dont on demande l'adversaire le plus fréquent. */
const POPULAR = 6;

interface Duel {
  mine: number;
  theirs: number;
  games: number;
}

interface Props {
  catalog: Catalog | null;
  tier: Bracket;
  max: Tier | null;
  onPick(mine: number, theirs: number): void;
}

/** Duels les plus joués, proposés tant qu'aucun champion n'est choisi. Sans donnée : rien. */
export default function Frequent({ catalog, tier, max, onPick }: Props) {
  const bridge = useBridge();
  const [duels, setDuels] = useState<Duel[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    const load = async () => {
      const list = await bridge.getTierlist(null, tier, max, null);
      const popular = [...list.entries].sort((a, b) => b.games - a.games).slice(0, POPULAR);
      const found = await Promise.all(
        popular.map((e) =>
          bridge
            .getChampionMatchups(e.championId, e.role, tier, max)
            .then((m): Duel | null => {
              const top = [...m.matchups].sort((a, b) => b.games - a.games)[0];
              return top ? { mine: e.championId, theirs: top.opponentId, games: top.games } : null;
            })
            .catch(() => null),
        ),
      );
      if (alive) setDuels(found.filter((d): d is Duel => d !== null && d.mine !== d.theirs));
    };
    load().catch((err: unknown) => {
      console.error("frequent_duels", err);
      // « Aucune donnée » n'est pas une panne : seul le silence du serveur se dit.
      if (alive && err !== "not_found") setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [bridge, tier, max, attempt]);

  if (failed)
    return (
      <EmptyBox>
        <p role="alert">{t("matchups.failed")}</p>
        <button type="button" className="seg wide" onClick={() => setAttempt((n) => n + 1)}>
          {t("common.retry")}
        </button>
      </EmptyBox>
    );
  if (duels.length === 0) return null;
  return (
    <section className="mu-known">
    <h2>{t("matchups.frequent")}</h2>
    <ul className="mu-chips mu-frequent" aria-label={t("matchups.frequent")}>
      {duels.map((d) => {
        const mine = championName(catalog, d.mine, "");
        const theirs = championName(catalog, d.theirs, "");
        return (
          <li key={`${d.mine}-${d.theirs}`}>
            <button type="button" aria-label={t("matchups.versus", { a: mine, b: theirs })} onClick={() => onPick(d.mine, d.theirs)}>
              <Art src={centeredOf(catalog, d.mine, "")} lazy />
              <Art src={centeredOf(catalog, d.theirs, "")} lazy />
              <strong>{t("matchups.versus", { a: mine, b: theirs })}</strong>
              <small>{t("matchups.games", { n: count(d.games) })}</small>
            </button>
          </li>
        );
      })}
    </ul>
    </section>
  );
}
