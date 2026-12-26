// Les phrases d'un moment : titre et explication.
import { count } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchSummary } from "../../generated/MatchSummary";
import { t, type TKey } from "../../i18n";
import { duration } from "../../profile-format";
import { champOf } from "../match/parts";
import { zone, type Moment } from "./moments";

export function words(m: Moment, match: MatchSummary, catalog: Catalog | null) {
  const champion = (i: number | null | undefined) => (i === null || i === undefined ? "" : champOf(match.participants[i]!, catalog));
  const where = (z: Moment["myZone"]) => (z ? t(`postgame.zone.${z}` as TKey) : "");
  const objective = m.objective ? t(`postgame.objective.${m.objective}` as TKey) : "";
  switch (m.kind) {
    case "blindDeath": {
      const by = m.killer === null || m.killer === undefined ? t("postgame.text.executed") : t("postgame.text.killedBy", { champion: champion(m.killer) });
      const ward = m.sinceWardS == null ? t("postgame.text.noWardYet") : t("postgame.text.noWard", { time: duration(m.sinceWardS) });
      return { title: t("postgame.title.blindDeath", { where: t(`postgame.in.${zone(m.x, m.y)}` as TKey) }), text: `${by} ${ward}` };
    }
    case "duelWon": {
      const text = t("postgame.text.duelWon", { champion: champion(m.victim) });
      const ahead = m.goldAhead != null && m.goldAhead > 0 ? ` ${t("postgame.text.goldAhead", { n: count(m.goldAhead) })}` : "";
      return { title: t("postgame.title.duelWon", { champion: champion(m.victim) }), text: text + ahead };
    }
    case "fightWon":
    case "fightLost":
      return { title: t(`postgame.title.${m.kind}` as TKey), text: t("postgame.text.fight", { ours: m.ours!, theirs: m.theirs! }) };
    case "objectiveLost":
      return {
        title: t(m.away ? "postgame.title.objectiveAway" : "postgame.title.objectiveLost", { objective }),
        text: m.myZone ? t("postgame.text.youWere", { where: where(m.myZone) }) : t("postgame.text.objectiveLost"),
      };
    case "objectiveTaken":
      return { title: t("postgame.title.objectiveTaken", { objective }), text: t("postgame.text.objectiveTaken") };
  }
}
