import { describe, expect, it } from "vitest";
import controls from "./styles/controls.css?raw";
import { LIGHT_TOKENS, lighten, lightSheet } from "./light-theme";
import source from "./theme-source";

const sheets = import.meta.glob("./{theme,styles/*}.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("feuilles de l'application", () => {
  it("la source du thème réunit les sept feuilles, dans l'ordre de chargement", () => {
    const order = ["./theme.css", "./styles/controls.css", "./styles/shell.css", "./styles/player.css", "./styles/meta.css", "./styles/fiche.css", "./styles/live.css"];
    expect(source).toBe(order.map((name) => sheets[name]).join("\n"));
  });

  it("le thème clair convertit aussi les règles des nouvelles feuilles", () => {
    expect(controls).toContain("aria-invalid");
    expect(lightSheet(source)).toContain(lighten(controls));
  });
});

describe("jetons communs", () => {
  const root = /:root\s*\{([^}]*)\}/.exec(source.replace(/\/\*[\s\S]*?\*\//g, ""))![1]!;

  it("états et arrondis sont déclarés dans le premier :root, celui que lit le thème clair", () => {
    for (const v of ["--ok: #b9e58a", "--warn: #fcce81", "--bad: #f07c86", "--r-s: 6px", "--r-m: 8px", "--r-l: 12px"]) expect(root).toContain(v);
  });

  it("en clair, un état a la couleur que la conversion donnait au texte écrit en dur", () => {
    for (const [name, dark] of [["--ok", "#b9e58a"], ["--warn", "#fcce81"], ["--bad", "#f07c86"]] as const) {
      expect(lighten(`a { color: ${dark}; }`)).toContain(`color: ${LIGHT_TOKENS[name]};`);
    }
  });
});
