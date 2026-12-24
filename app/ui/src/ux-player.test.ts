import { describe, expect, it } from "vitest";
import css from "./styles/player.css?raw";

const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selectors: selector!.split(/,(?![^()]*\))/).map((s) => s.trim()), body: body! }));
const bodies = (selector: string) => rules.filter((r) => r.selectors.includes(selector)).map((r) => r.body).join(";");

describe("finitions du joueur et des parties", () => {
  it("toute la ligne d'une partie répond : survol, appui, focus, chevron", () => {
    for (const s of [".match-sum:hover", ".pmatch:hover", ".match-sum:active:not(:disabled)", ".pmatch:active:not(:disabled)", ".match:focus-within"]) expect(bodies(s), s).not.toBe("");
    expect(bodies(".match-sum:hover .chev")).toContain("translate: 2px 0");
    expect(bodies(".chev")).toMatch(/transition: translate var\(--d-fast\)/);
  });

  it("les petites commandes du tableau de bord ont une cible de 24 px, sans grossir", () => {
    for (const s of [".dspot-watch::after", ".dspot-arrow::after", ".dminis button::after", ".dovl-text button::after"]) {
      expect(bodies(s), s).toContain("width: max(100%, 24px)");
      expect(bodies(s), s).toContain("height: max(100%, 24px)");
    }
  });

  it("aucun déplacement sur les blocs denses, et jamais la mise en page animée", () => {
    expect(plain).not.toMatch(/transform: translate[XY]?\([^)]*\)[^}]*}[^{]*:hover/);
    expect(plain).not.toMatch(/transition:[^;}]*\b(width|height|top|left|margin|all)\b/);
  });
});
