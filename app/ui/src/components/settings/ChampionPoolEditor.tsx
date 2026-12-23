import { useState, type FormEvent } from "react";
import { ROLE_BUTTONS, ROLE_LABEL } from "../../format";
import type { Catalog } from "../../generated/Catalog";
import type { ChampionPool } from "../../generated/ChampionPool";
import type { Role } from "../../generated/Role";
import { t, LANG, LOCALE } from "../../i18n";
import { championImage, championName } from "../../profile-format";

/** Même limite que côté Rust (`settings::POOL_MAX`). */
export const POOL_MAX = 10;
export const EMPTY_POOL_INPUTS: Record<Role, string> = { top: "", jungle: "", mid: "", adc: "", support: "" };

/** Sans accents, casse, espaces ni ponctuation : « kaisa » trouve « Kai'Sa ». */
const fold = (text: string) => text.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase(LOCALE);

interface Props {
  pool: ChampionPool;
  catalog: Catalog | null;
  /** Saisies en cours, gardées par l'écran : changer de page ne les perd pas. */
  inputs: Record<Role, string>;
  onInputs(next: Record<Role, string>): void;
  onChange(pool: ChampionPool): void;
}

export default function ChampionPoolEditor({ pool, catalog, inputs, onInputs, onChange }: Props) {
  const [problem, setProblem] = useState<{ role: Role; text: string } | null>(null);
  const champions = Object.entries(catalog?.championNames ?? {})
    .map(([id, name]) => ({ id: Number(id), name }))
    .sort((a, b) => a.name.localeCompare(b.name, LANG));

  const write = (role: Role, text: string) => {
    setProblem(null);
    onInputs({ ...inputs, [role]: text });
  };

  const add = (role: Role) => (e: FormEvent) => {
    e.preventDefault();
    const typed = inputs[role].trim();
    if (!typed) return;
    const found = champions.find((c) => fold(c.name) === fold(typed));
    const refuse = (text: string) => setProblem({ role, text });
    if (!found) return refuse(t("settings.poolUnknown", { name: typed }));
    if (pool[role].includes(found.id)) return refuse(t("settings.poolTwice", { name: found.name }));
    if (pool[role].length >= POOL_MAX) return refuse(t("settings.poolFull", { n: POOL_MAX }));
    write(role, "");
    onChange({ ...pool, [role]: [...pool[role], found.id] });
  };

  return (
    <div className="st-pool">
      {champions.length === 0 && <p className="st-note">{t("settings.poolNoCatalog")}</p>}
      <datalist id="pool-champions">
        {champions.map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
      {ROLE_BUTTONS.map(({ role }) => (
        <div key={role} className="st-pool-role" role="group" aria-label={t("settings.poolGroup", { role: ROLE_LABEL[role] })}>
          <strong>{ROLE_LABEL[role]}</strong>
          <ul>
            {pool[role].map((id) => {
              const name = championName(catalog, id, "");
              const img = championImage(catalog, id, "");
              return (
                <li key={id}>
                  {img && <img src={img} alt="" width="18" height="18" />}
                  <span>{name}</span>
                  <button type="button" aria-label={t("settings.poolRemove", { name })} onClick={() => onChange({ ...pool, [role]: pool[role].filter((x) => x !== id) })}>
                    <span aria-hidden="true">{"\u00d7"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <form onSubmit={add(role)}>
            <input className="st-input" list="pool-champions" aria-label={t("settings.poolAdd", { role: ROLE_LABEL[role] })} placeholder={t("settings.poolPlaceholder")} spellCheck={false} autoComplete="off" value={inputs[role]} onChange={(e) => write(role, e.target.value)} />
            <button type="submit" className="st-btn" disabled={inputs[role].trim() === ""}>
              {t("settings.poolButton")}
            </button>
          </form>
          {problem?.role === role && (
            <p className="st-note warn" role="alert">
              {problem.text}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
