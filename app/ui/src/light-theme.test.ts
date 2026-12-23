import { describe, expect, it } from "vitest";
import css from "./theme.css?raw";
import { LIGHT_TOKENS, lighten, lightSheet } from "./light-theme";

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe("thème clair : conversion", () => {
  it("éclaircit les surfaces sombres et assombrit le texte clair", () => {
    expect(lighten(".a { background: #242736; color: #dcdde6; }")).toMatch(/background: #[d-f][0-9a-f]{5}; color: #[0-5][0-9a-f]{5};/);
  });

  it("assombrit les couleurs vives écrites sur fond clair, en gardant la teinte", () => {
    // Le rouge de défaite reste rouge et lisible.
    const red = /color: (#[0-9a-f]{6})/.exec(lighten(".a { color: #f07c86; }"))![1]!;
    expect(contrast(red, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(parseInt(red.slice(1, 3), 16)).toBeGreaterThan(parseInt(red.slice(3, 5), 16) * 2);
  });

  it("laisse le texte d'un bouton à fond coloré", () => {
    expect(lighten(".b { background: #4a55c9; color: #fff; }")).toContain("color: #fff;");
  });

  it("ne touche pas aux zones posées sur une illustration", () => {
    const rule = ".dspot-badge { color: #fff; background: rgba(17, 17, 20, 0.82); }";
    expect(lighten(rule)).toBe(rule);
  });

  it("entre dans les blocs @media", () => {
    expect(lighten("@media (max-width: 10px) { .a { color: #e8e6ef; } }")).not.toContain("#e8e6ef");
  });
});

describe("thème clair : feuille complète", () => {
  it("reprend theme.css puis redéfinit les jetons, sombres sur les illustrations", () => {
    const sheet = lightSheet(css);
    expect(sheet).toContain("color-scheme: light");
    expect(sheet).toMatch(/:is\(\.dhero,[^)]*\) \{[^}]*--text: #e8e6ef;/);
  });

  it.each(["--text", "--text2", "--muted", "--acc"])("%s reste lisible sur les surfaces claires", (token) => {
    for (const surface of ["--bg", "--panel", "--panel2", "--page", "--win-bg", "--loss-bg"]) {
      expect(contrast(LIGHT_TOKENS[token]!, LIGHT_TOKENS[surface]!), `${token} sur ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
