import { describe, expect, it } from "vitest";
import css from "./theme.css?raw";

/* Audit de nuit, lot D2 : lisibilité, cibles de clic et largeurs en grande fenêtre. */
const block = css.slice(css.indexOf("/* ---- Confort de lecture"));
const rule = (selector: string) => {
  const found = [...block.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, list]) => list!.split(/,\s*/).some((s) => s.trim() === selector));
  return found.map((m) => m[2]).join(";");
};

describe("petits textes", () => {
  it.each([".app .acc-region", ".app .acc-level", ".app .dhero-region", ".app .dhero-level", ".app .gd-level", ".app .m-champ .lvl"])("%s reste à 10 px au moins", (s) => {
    expect(rule(s)).toMatch(/font-size:\s*max\(10px,/);
  });

  it.each([".app .sidebar .acc-rank", ".app .pmatch-when small", ".app .pmatch-time", ".app .pmatch-kda small", ".app .pmatch-cs small", ".app .dtile-delta", ".app .dpodium small", ".app .dlanes small", ".app .cp-pct small", ".app .cp-roles small", ".app .sx-pill", ".app .champion li > small", ".app .sx-head > small", ".app .sx-levels span"])("%s (une donnée) reste à 11 px au moins", (s) => {
    expect(rule(s)).toMatch(/font-size:\s*(max\(11px,|11px)/);
  });
});

describe("cibles de clic", () => {
  it.each([".app .droles button", ".app .sx-loadout .cp-item > button"])("%s fait 24 px de haut au moins", (s) => {
    expect(rule(s)).toMatch(/min-height:\s*24px/);
  });
  it.each([".app .tl-help::before", ".app .hc-said::before"])("%s agrandit la zone sans déplacer le texte", (s) => {
    expect(rule(s)).toMatch(/position:\s*absolute/);
    expect(rule(s)).toMatch(/inset:\s*-[4-9]px/);
  });
});

describe("barre latérale en petite fenêtre", () => {
  it("est assez large pour ses libellés", () => {
    expect(rule(".app .sidebar")).toMatch(/flex-basis:\s*clamp\(16\dpx/);
  });
});

describe("tier list : alignements", () => {
  it("la flèche du tri sort du flux : le libellé reste au centre de sa colonne", () => {
    expect(rule(".app .page.tierlist .tl-table:not(.duo) thead .sort-mark")).toMatch(/position:\s*absolute/);
  });
  it("le nom est centré sur le portrait", () => {
    expect(rule(".app .page.tierlist .tl-table:not(.duo) .c-champ .tl-open")).toMatch(/vertical-align:\s*middle/);
  });
});

describe("grande fenêtre", () => {
  it("le tableau des scores garde sa largeur de lecture", () => {
    expect(rule(".app .page .pg-body")).toMatch(/max-width:\s*1200px/);
  });
  it("l'historique ne laisse pas de vide au bout des lignes", () => {
    expect(rule(".app .body > main.page.history:not(.postgame) > :not(.gd)")).toMatch(/max-width:\s*8\d\dpx/);
  });
  it("la collection s'aligne sur son titre", () => {
    expect(rule(".app .page.collection > *")).toMatch(/max-width:\s*91em/);
  });
});

describe("radar de la sélection", () => {
  it("les deux noms du bas s'écartent l'un de l'autre", () => {
    expect(rule(".sx-radar text:nth-of-type(3)")).toMatch(/text-anchor:\s*start/);
    expect(rule(".sx-radar text:nth-of-type(4)")).toMatch(/text-anchor:\s*end/);
  });
});
