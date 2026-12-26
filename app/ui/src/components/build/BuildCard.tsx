import { count, nameOr, pct0, toned } from "../../format";
import type { BuildOption } from "../../generated/BuildOption";
import type { Catalog } from "../../generated/Catalog";
import { t } from "../../i18n";
import { tip } from "../../ui/Tips";
import { THIN } from "../champion/enough";
import GameIcon from "../GameIcon";
import { gamesText } from "./builds";
import { baselineNote, buildTone, ToneMark } from "./tone";
import "./build.css";

/** Ce qui nomme un build : son premier objet, ou ce qu'il a de différent des autres qui commencent pareil. */
export function leadOf(build: BuildOption, all: readonly BuildOption[]): { item?: number; rune?: number } {
  const [first] = build.core;
  const rune = build.runes.perkIds[0]!;
  if (first === undefined) return { rune };
  const twins = all.filter((b) => b !== build && b.core[0] === first);
  if (twins.length === 0) return { item: first };
  const own = build.core.find((id) => twins.every((b) => !b.core.includes(id)));
  if (own !== undefined) return { item: own };
  return twins.every((b) => b.runes.perkIds[0] !== rune) ? { rune } : { item: first };
}

/** Le contenu d'un choix de build : objet clé, rune maîtresse, victoires et parties. */
export default function BuildCard({ build, all, catalog, baseline }: { build: BuildOption; all: readonly BuildOption[]; catalog: Catalog | null; baseline: number | undefined }) {
  const rune = build.runes.perkIds[0]!;
  const lead = leadOf(build, all);
  const item = lead.item ?? build.core[0];
  const tone = buildTone(build.winRate, build.games, baseline);
  return (
    <>
      <span className="bcard-icon" aria-hidden="true">
        <GameIcon src={item === undefined ? undefined : catalog?.itemIcons?.[item]} fallback={null} />
        <GameIcon src={catalog?.runeIcons?.[rune]} fallback={null} />
      </span>
      <strong>{lead.item === undefined ? nameOr(catalog?.runeNames, rune) : nameOr(catalog?.itemNames, lead.item)}</strong>
      <span className="bcard-rate">
        {build.games >= THIN && (
          <b className={tone ?? (toned(build.games) ? undefined : "thin")}>
            <ToneMark tone={tone} />
            {pct0(build.winRate)}
          </b>
        )}
        <small>{gamesText(build.games)}</small>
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
