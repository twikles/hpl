// Petites briques communes aux vues du détail d'une partie.
import { initials, nameOr } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { PlayerScore } from "../../generated/PlayerScore";
import { t } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import AnimatedNumber from "../AnimatedNumber";
import GameIcon from "../GameIcon";
import { scoreTone } from "../profile/score-format";

export const champOf = (p: MatchParticipant, catalog: Catalog | null) => championName(catalog, p.championId, p.championName);
export const nameOfPlayer = (p: MatchParticipant, catalog: Catalog | null) => p.gameName || champOf(p, catalog);

export function ChampFace({ p, catalog, size, level }: { p: MatchParticipant; catalog: Catalog | null; size: number; level?: boolean }) {
  const name = champOf(p, catalog);
  return (
    <span className="gd-face" style={{ width: size, height: size }} title={name}>
      <GameIcon src={championImage(catalog, p.championId, p.championName)} fallback={<span aria-hidden="true">{initials(name)}</span>} />
      <span className="sr-only">{name}</span>
      {level && (
        <span className="gd-level mono" title={t("game.level", { n: p.championLevel })}>
          {p.championLevel}
        </span>
      )}
    </span>
  );
}

/** Icône d'objet, de sort ou de rune ; le nom reste lu par les lecteurs d'écran. */
export function Pic({ src, name, className = "" }: { src: string | undefined; name: string; className?: string }) {
  return (
    <span className={`gd-pic ${className}`} title={name}>
      <GameIcon src={src} fallback={<span aria-hidden="true">{initials(name)}</span>} />
      <span className="sr-only">{name}</span>
    </span>
  );
}

export function SpellsRunes({ p, catalog }: { p: MatchParticipant; catalog: Catalog | null }) {
  const spell = (id: number) => <Pic src={catalog?.spellIcons[id]} name={nameOr(catalog?.spellNames, id)} />;
  const rune = (id: number) =>
    id > 0 ? <Pic src={catalog?.runeIcons[id]} name={nameOr(catalog?.runeNames, id)} /> : <span className="gd-pic gd-void" />;
  return (
    <span className="gd-loadout">
      {spell(p.spells[0])}
      {rune(p.keystone)}
      {spell(p.spells[1])}
      {rune(p.secondaryStyle)}
    </span>
  );
}

export function Items({ items, catalog }: { items: number[]; catalog: Catalog | null }) {
  return (
    <span className="gd-items">
      {items.map((id, i) =>
        id ? (
          <Pic key={i} className={i === 6 ? "trinket" : ""} src={catalog?.itemIcons[id]} name={nameOr(catalog?.itemNames, id)} />
        ) : (
          <span key={i} className={`gd-pic gd-void${i === 6 ? " trinket" : ""}`} />
        ),
      )}
    </span>
  );
}

/** Anneau de note /100 ; le chiffre monte, les lecteurs d'écran n'entendent que la valeur finale. */
export function ScoreRing({ score, size }: { score: PlayerScore; size: number }) {
  return (
    <span className="gd-ring" style={{ width: size, height: size }}>
      <svg className={`donut ${scoreTone(score.points)}`} style={{ width: size, height: size }} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" className="track" />
        <circle cx="12" cy="12" r="10" pathLength="100" strokeDasharray={`${score.points} 100`} transform="rotate(-90 12 12)" />
      </svg>
      <span className="gd-ring-n mono" aria-hidden="true">
        <AnimatedNumber value={score.points} format={(n) => String(Math.round(n))} />
      </span>
      <span className="sr-only">{t("score.label", { n: score.points })}</span>
    </span>
  );
}
