import { count, nameOr, pct0, toned } from "../../format";
import type { BuildOption } from "../../generated/BuildOption";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { tip } from "../../ui/Tips";
import GameIcon from "../GameIcon";
import { baselineNote, buildTone, ToneMark } from "./tone";
import "./build.css";

/** Le contenu d'un choix de build : objet clé, rune maîtresse, victoires et parties. */
export default function BuildCard({ build, catalog, baseline }: { build: BuildOption; catalog: Catalog | null; baseline: number | undefined }) {
  const first = build.core[0];
  const tone = buildTone(build.winRate, build.games, baseline);
  return (
    <>
      <span className="bcard-icon" aria-hidden="true">
        <GameIcon src={first === undefined ? undefined : catalog?.itemIcons?.[first]} fallback={null} />
        <GameIcon src={catalog?.runeIcons?.[build.runes.perkIds[0]!]} fallback={null} />
      </span>
      <strong>{first === undefined ? nameOr(catalog?.runeNames, build.runes.perkIds[0]!) : nameOr(catalog?.itemNames, first)}</strong>
      <span className="bcard-rate">
        <b className={tone ?? (toned(build.games) ? undefined : "thin")}>
          <ToneMark tone={tone} />
          {pct0(build.winRate)}
        </b>
        <small>{t("champpage.games", { n: count(build.games) })}</small>
      </span>
    </>
  );
}

/** Bulle et nom lu d'un choix : rune, objets, chiffres et leur comparaison à la moyenne. */
export function buildHint(build: BuildOption, catalog: Catalog | null, baseline: number | undefined): { "aria-label": string; "data-tip"?: string } {
  const items = build.core.map((id) => nameOr(catalog?.itemNames, id));
  const title = [nameOr(catalog?.runeNames, build.runes.perkIds[0]!), ...items.slice(0, 1)].join(" · ");
  const notes = [toned(build.games) ? null : t("uxmeta.indicative"), baselineNote(buildTone(build.winRate, build.games, baseline), baseline)].filter(Boolean);
  const row = t("draft.buildRow", { title, items: items.join(", "), winRate: pct0(build.winRate), games: count(build.games) });
  return { "aria-label": [row, ...notes].join(". "), ...tip([title, ...notes].join("\n")) };
}
