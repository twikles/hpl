// Registre du Data Studio : une mesure à l'écran = une ligne ici.
import type { StudioMetric } from "../../generated/StudioMetric";
import type { TKey } from "../../i18n";

export const SECTIONS = [
  { id: "game", label: "studio.section.game" },
  { id: "combat", label: "studio.section.combat" },
  { id: "farm", label: "studio.section.farm" },
  { id: "objectives", label: "studio.section.objectives" },
  { id: "vision", label: "studio.section.vision" },
  { id: "mechanics", label: "studio.section.mechanics" },
] as const satisfies readonly { id: string; label: TKey }[];

export interface StudioEntry {
  id: string;
  section: (typeof SECTIONS)[number]["id"];
  label: TKey;
  why: TKey;
  /** Une mesure, ou deux montrées côte à côte (côté bleu et rouge, Flash D et F). */
  metrics: readonly [StudioMetric] | readonly [StudioMetric, StudioMetric];
  /** Intitulés des deux barres. */
  sides?: readonly [TKey, TKey];
  /** `up` : plus haut = mieux ; `down` : plus bas = mieux ; `none` : ni l'un ni l'autre. */
  better: "up" | "down" | "none";
}

const one = (section: StudioEntry["section"], id: StudioMetric, better: StudioEntry["better"]): StudioEntry => ({
  id,
  section,
  better,
  metrics: [id],
  label: `studio.m.${id}` as TKey,
  why: `studio.why.${id}` as TKey,
});

const two = (section: StudioEntry["section"], id: string, metrics: [StudioMetric, StudioMetric], sides: [TKey, TKey]): StudioEntry => ({
  id,
  section,
  metrics,
  sides,
  better: "none",
  label: `studio.m.${id}` as TKey,
  why: `studio.why.${id}` as TKey,
});

export const METRICS: readonly StudioEntry[] = [
  one("game", "duration", "none"),
  two("game", "side", ["win_blue", "win_red"], ["studio.side.blue", "studio.side.red"]),
  one("game", "win_early", "up"),
  one("game", "win_late", "up"),
  one("combat", "kills", "up"),
  one("combat", "deaths", "down"),
  one("combat", "assists", "up"),
  one("combat", "kda", "up"),
  one("combat", "ghost_cleanse", "none"),
  one("combat", "solo_kills", "up"),
  one("combat", "first_blood", "up"),
  one("combat", "pentakills", "up"),
  one("combat", "damage", "up"),
  one("combat", "damage_taken", "none"),
  one("combat", "time_dead", "down"),
  one("farm", "cs", "up"),
  one("farm", "gold", "up"),
  one("farm", "cs_15", "up"),
  one("farm", "gold_15", "up"),
  one("farm", "xp_15", "up"),
  one("farm", "plates", "up"),
  one("objectives", "dragons", "up"),
  one("objectives", "barons", "up"),
  one("objectives", "void_grubs", "up"),
  one("objectives", "heralds", "up"),
  one("objectives", "objectives_stolen", "up"),
  one("game", "surrender_win", "none"),
  one("game", "surrender_loss", "down"),
  one("vision", "vision", "up"),
  one("vision", "control_wards", "up"),
  one("mechanics", "skillshots_dodged", "up"),
  one("mechanics", "pings", "none"),
  one("mechanics", "casts_q", "none"),
  one("mechanics", "casts_w", "none"),
  one("mechanics", "casts_e", "none"),
  one("mechanics", "casts_r", "none"),
  two("mechanics", "flash", ["flash_d", "flash_f"], ["studio.side.d", "studio.side.f"]),
  two("mechanics", "win_flash", ["win_flash_d", "win_flash_f"], ["studio.side.d", "studio.side.f"]),
];
