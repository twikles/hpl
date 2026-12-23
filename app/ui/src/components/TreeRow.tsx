import type { Catalog } from "../generated/Catalog";
import GameIcon from "./GameIcon";

/** Les arbres du jeu au-dessus d'une colonne de runes ; le nom de l'arbre pris est écrit à côté. */
export default function TreeRow({ chosen, catalog, icon, without }: { chosen: number; catalog: Catalog | null; icon?(id: number): string | null | undefined; without?: number }) {
  const trees = (catalog?.runeTrees ?? []).filter((tree) => tree.id !== without);
  return (
    <div className="tree-row" aria-hidden="true">
      {trees.map(({ id }) => (
        <span key={id} className={id === chosen ? "on" : undefined}>
          <GameIcon src={icon?.(id) ?? catalog?.runeIcons?.[id]} fallback={<span className="sx-dot" />} />
        </span>
      ))}
    </div>
  );
}
