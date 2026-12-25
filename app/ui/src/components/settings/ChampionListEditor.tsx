import { useState, type FormEvent } from "react";
import type { Catalog } from "../../generated/Catalog";
import { t, LANG, LOCALE } from "../../i18n";
import { championImage, championName } from "../../profile-format";
import Pic from "../Pic";

/** Même limite que côté Rust (`settings::POOL_MAX`). */
export const POOL_MAX = 10;

/** Sans accents, casse, espaces ni ponctuation : « kaisa » trouve « Kai'Sa ». */
const fold = (text: string) => text.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLocaleLowerCase(LOCALE);

interface Props {
  title: string;
  groupLabel: string;
  addLabel: string;
  ids: number[];
  catalog: Catalog | null;
  /** Saisie en cours, gardée par l'écran : changer de page ne la perd pas. */
  input: string;
  onInput(text: string): void;
  onChange(ids: number[]): void;
}

/** Une liste de champions : puces à retirer et saisie avec suggestions. */
export default function ChampionListEditor({ title, groupLabel, addLabel, ids, catalog, input, onInput, onChange }: Props) {
  const [problem, setProblem] = useState<string | null>(null);
  const champions = Object.entries(catalog?.championNames ?? {})
    .map(([id, name]) => ({ id: Number(id), name }))
    .sort((a, b) => a.name.localeCompare(b.name, LANG));

  const write = (text: string) => {
    setProblem(null);
    onInput(text);
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const typed = input.trim();
    if (!typed) return;
    const found = champions.find((c) => fold(c.name) === fold(typed));
    if (!found) return setProblem(t("settings.poolUnknown", { name: typed }));
    if (ids.includes(found.id)) return setProblem(t("settings.poolTwice", { name: found.name }));
    if (ids.length >= POOL_MAX) return setProblem(t("settings.poolFull", { n: POOL_MAX }));
    write("");
    onChange([...ids, found.id]);
  };

  return (
    <div className="st-pool-role" role="group" aria-label={groupLabel}>
      <strong>{title}</strong>
      <ul>
        {ids.map((id) => {
          const name = championName(catalog, id, "");
          const img = championImage(catalog, id, "");
          return (
            <li key={id}>
              <Pic src={img} width="18" height="18" />
              <span>{name}</span>
              <button type="button" aria-label={t("settings.poolRemove", { name })} onClick={() => onChange(ids.filter((x) => x !== id))}>
                <span aria-hidden="true">{"\u00d7"}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <form onSubmit={add}>
        <input className="st-input" list="pool-champions" aria-label={addLabel} placeholder={t("settings.poolPlaceholder")} spellCheck={false} autoComplete="off" value={input} onChange={(e) => write(e.target.value)} />
        <button type="submit" className="st-btn" disabled={input.trim() === ""}>
          {t("settings.poolButton")}
        </button>
      </form>
      {problem && (
        <p className="st-note warn" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Suggestions de saisie, une fois par page. */
export function ChampionOptions({ catalog }: { catalog: Catalog | null }) {
  const names = Object.values(catalog?.championNames ?? {}).sort((a, b) => a.localeCompare(b, LANG));
  if (names.length === 0) return <p className="st-note">{t("settings.poolNoCatalog")}</p>;
  return (
    <datalist id="pool-champions">
      {names.map((name) => (
        <option key={name} value={name} />
      ))}
    </datalist>
  );
}
