import { describe, expect, it } from "vitest";
import controls from "./styles/controls.css?raw";
import { lighten, lightSheet } from "./light-theme";
import source from "./theme-source";

const sheets = import.meta.glob("./{theme,styles/*}.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("feuilles de l'application", () => {
  it("la source du thème réunit les cinq feuilles, dans l'ordre de chargement", () => {
    const order = ["./theme.css", "./styles/controls.css", "./styles/shell.css", "./styles/player.css", "./styles/meta.css"];
    expect(source).toBe(order.map((name) => sheets[name]).join("\n"));
  });

  it("le thème clair convertit aussi les règles des nouvelles feuilles", () => {
    expect(controls).toContain("aria-invalid");
    expect(lightSheet(source)).toContain(lighten(controls));
  });
});
