/** Ce qui est ouvert par-dessus la page (fenêtres, menus, panneaux), le dernier au-dessus.
 *  Une seule pile : Échap et le clic dehors savent qui est devant. */
export interface Layer {
  modal?: boolean;
  /** Vrai si l'élément est dans cette couche. */
  contains(node: Node): boolean;
  /** Repère dans la page, pour savoir dans quelle fenêtre la couche est posée. */
  anchor(): Node | null | undefined;
}

const stack: Layer[] = [];

/** Une fenêtre se glisse sous ce qui est déjà ouvert chez elle (montés ensemble,
 *  l'enfant s'inscrit avant elle). Rend le retrait. */
export function pushLayer(layer: Layer): () => void {
  const child = layer.modal
    ? stack.findIndex((other) => {
        const node = other.anchor();
        return node != null && layer.contains(node);
      })
    : -1;
  stack.splice(child < 0 ? stack.length : child, 0, layer);
  return () => void stack.splice(stack.indexOf(layer), 1);
}

export const isTop = (layer: Layer) => stack[stack.length - 1] === layer;

export const isTopModal = (layer: Layer) => stack.filter((other) => other.modal).pop() === layer;

/** Vrai si l'élément est dans une couche posée au-dessus de celle-ci. */
export const isAbove = (layer: Layer, node: Node) => stack.slice(stack.indexOf(layer) + 1).some((other) => other.contains(node));
