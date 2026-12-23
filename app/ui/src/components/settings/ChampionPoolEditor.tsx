import { ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionPool } from "../../generated/ChampionPool";
import type { Role } from "../../generated/Role";
import { t } from "../../i18n";
import ChampionListEditor, { ChampionOptions } from "./ChampionListEditor";

export { POOL_MAX } from "./ChampionListEditor";
export const EMPTY_POOL_INPUTS: Record<Role, string> = { top: "", jungle: "", mid: "", adc: "", support: "" };

interface Props {
  pool: ChampionPool;
  catalog: Catalog | null;
  /** Saisies en cours, gardées par l'écran : changer de page ne les perd pas. */
  inputs: Record<Role, string>;
  onInputs(next: Record<Role, string>): void;
  onChange(pool: ChampionPool): void;
  /** Pool « tous les rôles » : sert quand celui d'un rôle est vide. */
  any: { ids: number[]; input: string; onInput(text: string): void; onChange(ids: number[]): void };
}

export default function ChampionPoolEditor({ pool, catalog, inputs, onInputs, onChange, any }: Props) {
  return (
    <div className="st-pool">
      <ChampionOptions catalog={catalog} />
      {ROLE_BUTTONS.map(({ role }) => (
        <ChampionListEditor
          key={role}
          title={ROLE_LABEL[role]}
          groupLabel={t("settings.poolGroup", { role: ROLE_LABEL[role] })}
          addLabel={t("settings.poolAdd", { role: ROLE_LABEL[role] })}
          ids={pool[role]}
          catalog={catalog}
          input={inputs[role]}
          onInput={(text) => onInputs({ ...inputs, [role]: text })}
          onChange={(ids) => onChange({ ...pool, [role]: ids })}
        />
      ))}
      <ChampionListEditor
        title={t("settings.poolAnyTitle")}
        groupLabel={t("settings.poolAnyGroup")}
        addLabel={t("settings.poolAnyAdd")}
        catalog={catalog}
        {...any}
      />
    </div>
  );
}
