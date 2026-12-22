import { BRACKET_OPTIONS } from "../format";
import type { Bracket } from "../generated/Bracket";
import { TierGem } from "./profile/RankCard";
import type { Option } from "./Select";

/** Tranches de rang, avec l'emblème officiel quand la tranche en a un. */
export const RANK_OPTIONS: readonly Option<Bracket>[] = BRACKET_OPTIONS.map((o) => ({
  ...o,
  icon: o.value === "ALL" ? undefined : <TierGem tier={o.value} />,
}));
