import { describe, expect, it } from "vitest";
import css from "../styles/controls.css?raw";

const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));

const busy = (inner = "") => {
  const button = document.createElement("button");
  button.setAttribute("aria-busy", "true");
  button.innerHTML = inner;
  return button;
};

/** Vrai si une règle dessine la barre commune sur ce bouton. */
const swept = (button: Element) =>
  rules.some((r) => r.body.includes("sweep") && r.selector.endsWith("::after") && !r.selector.startsWith("html[") && button.matches(r.selector.slice(0, -"::after".length)));

describe("bouton occupé", () => {
  it("porte la barre commune, sauf s'il a déjà la sienne", () => {
    expect(swept(busy("Importer"))).toBe(true);
    expect(swept(busy('Importer<span class="import-progress"></span>'))).toBe(false);
  });

  it("garde le clic pour lui : rien derrière ne le reçoit", () => {
    const through = rules.filter((r) => r.selector.includes("aria-busy") && /pointer-events:\s*none/.test(r.body) && !r.selector.includes("::"));
    expect(through).toEqual([]);
  });
});
