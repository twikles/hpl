import { count } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { championImage, championName, duration, queueName } from "../../profile-format";
import CopyImage from "../CopyImage";
import type { OpenMatch } from "../match/match-data";

/** « Copier en image » d'une partie terminée, au Récap comme dans l'historique. */
export default function MatchCopy({ open, catalog }: { open: OpenMatch; catalog: Catalog | null }) {
  const { match, puuid } = open;
  const me = match.participants.find((p) => p.puuid === puuid);
  if (!me) return null;
  return (
    <CopyImage
      card={() => ({
        title: championName(catalog, me.championId, me.championName),
        subtitle: [t(match.remake ? "recap.remake" : me.win ? "match.win" : "match.loss"), queueName(match.queueId), duration(match.durationS)].join(" \u00b7 "),
        image: championImage(catalog, me.championId, me.championName),
        rows: [
          [t("recap.kda"), `${me.kills} / ${me.deaths} / ${me.assists}`],
          [t("recap.cs"), count(me.cs)],
          [t("recap.gold"), count(me.gold)],
          [t("recap.damage"), count(me.damage)],
        ],
      })}
    />
  );
}
