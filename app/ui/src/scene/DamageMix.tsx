// De quoi sont faits les dégâts d'une équipe : une barre et une ligne.
import { useEffect, useState } from "react";
import { useBridge } from "../bridge";
import { pct0 } from "../format";
import type { DamageMix as Mix } from "../generated/DamageMix";
import type { DraftPick } from "../generated/DraftPick";
import { t } from "../i18n";
import { isTransient, useRetry } from "../retry";

export type Mixes = ReadonlyMap<number, Mix>;

/** Dégâts moyens des champions ; `null` tant que le serveur n'en a pas (ancien, vide ou injoignable). */
export function useDamageMixes(active: boolean): Mixes | null {
  const bridge = useBridge();
  const [mixes, setMixes] = useState<Mixes | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick] = useRetry(failed ? "transient" : mixes ? "done" : "pending");
  useEffect(() => {
    if (!active) return;
    let alive = true;
    bridge
      .getDamageMix()
      .then(({ champions }) => {
        if (!alive) return;
        setFailed(false);
        setMixes(champions.length > 0 ? new Map(champions.map((c) => [c.championId, c])) : null);
      })
      .catch((err: unknown) => {
        if (err !== "not_found") console.error("get_damage_mix", err);
        if (alive) setFailed(isTransient(err));
      });
    return () => {
      alive = false;
    };
  }, [bridge, active, tick]);
  return mixes;
}

const KINDS = [
  { kind: "physical", label: "mix.physical", full: "mix.physicalFull" },
  { kind: "magic", label: "mix.magic", full: "mix.magicFull" },
  { kind: "raw", label: "mix.raw", full: "mix.rawFull" },
] as const;

/** Parts arrondies au pour cent, dont la somme fait 100 ; `null` si un champion choisi manque de parties. */
export function damageShares(picks: readonly DraftPick[], mixes: Mixes): number[] | null {
  const chosen = picks.filter((p) => p.championId !== 0 && !p.hovering).map((p) => mixes.get(p.championId));
  const sums = KINDS.map(({ kind }) => chosen.reduce((sum, m) => sum + (m?.[kind] ?? 0), 0));
  const total = sums.reduce((a, b) => a + b, 0);
  if (total === 0 || chosen.includes(undefined)) return null;
  const parts = sums.map((s) => Math.round((s / total) * 100));
  // L'arrondi se perd dans la plus grosse part, jamais dans une petite.
  const top = sums.indexOf(Math.max(...sums));
  parts[top]! += 100 - parts.reduce((a, b) => a + b, 0);
  return parts.map((p) => p / 100);
}

export default function DamageMix({ picks, mixes }: { picks: readonly DraftPick[]; mixes: Mixes }) {
  const shares = damageShares(picks, mixes);
  const some = picks.some((p) => p.championId !== 0 && !p.hovering);
  return (
    <div className="mix">
      <div className="mix-bar" aria-hidden="true">
        {shares && KINDS.map((k, i) => <i key={k.kind} className={k.kind} style={{ flexGrow: shares[i] }} />)}
      </div>
      <p className="sr-only">
        {`${t("mix.title")} : ${shares ? KINDS.map((k, i) => t(k.full, { rate: pct0(shares[i]!) })).join(", ") : t(some ? "mix.few" : "mix.wait")}`}
      </p>
      <p aria-hidden="true">
        {shares?.map((share, i) => (
          <span key={KINDS[i]!.kind} className={KINDS[i]!.kind}>
            {t(KINDS[i]!.label)} <b>{pct0(share)}</b>
          </span>
        ))}
      </p>
    </div>
  );
}
