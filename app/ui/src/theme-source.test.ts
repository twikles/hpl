import { describe, expect, it } from "vitest";
import source from "./theme-source";

const sheets = import.meta.glob("./{theme,styles/*}.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("feuilles de l'application", () => {
  it("la source du thème réunit les sept feuilles, dans l'ordre de chargement", () => {
    const order = ["./theme.css", "./styles/controls.css", "./styles/shell.css", "./styles/player.css", "./styles/meta.css", "./styles/fiche.css", "./styles/live.css"];
    expect(source).toBe(order.map((name) => sheets[name]).join("\n"));
  });
});

describe("jetons communs", () => {
  const root = /:root\s*\{([^}]*)\}/.exec(source.replace(/\/\*[\s\S]*?\*\//g, ""))![1]!;

  it("états et arrondis sont déclarés dans le premier :root", () => {
    for (const v of ["--ok: #b9e58a", "--warn: #fcce81", "--bad: #f07c86", "--r-s: 6px", "--r-m: 8px", "--r-l: 12px"]) expect(root).toContain(v);
  });
});
