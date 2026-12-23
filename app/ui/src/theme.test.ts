import { describe, expect, it } from "vitest";
import css from "./theme.css?raw";

/** Value of a custom property declared in `:root`. */
function token(name: string): string {
  const found = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\b`, "i").exec(css);
  if (!found) throw new Error(`--${name} is not a hex colour`);
  return found[1]!.toLowerCase();
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG 2.1 contrast ratio. */
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

describe("accent colour", () => {
  it("is periwinkle, with a darker shade for the main button", () => {
    expect(token("acc")).toBe("#a5b0f0");
    expect(token("acc-btn")).toBe("#7989e9");
    expect(css).not.toMatch(/#b4a4e0|180,\s*164,\s*224/i);
  });

  it.each(["acc", "acc-btn"])("keeps AA contrast for the text on %s", (fill) => {
    expect(contrast(token("on-acc"), token(fill))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["bg", "panel", "panel2", "page", "tab-on", "row"])("is readable as text on %s", (surface) => {
    expect(contrast(token("acc"), token(surface))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("tab-on-text"), token("tab-on"))).toBeGreaterThanOrEqual(4.5);
  });

  it("paints every main button with the button shade", () => {
    for (const selector of [".save", ".update-btn", ".st-btn.primary", ".cp-import", ".import"]) {
      const rules = css.split("}").filter((r) => r.split("{")[0]!.split(",").some((s) => s.trim().endsWith(selector)));
      expect(rules.some((r) => r.includes("var(--acc-btn)")), selector).toBe(true);
    }
  });
});

describe("fond neutre et illustration du champion", () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lines = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector} {`)).join("");

  it.each(["bg", "page", "panel", "panel2", "line", "line2", "cell", "row"])("la surface %s ne tire pas sur le bleu", (name) => {
    const c = channels(token(name));
    expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(5);
  });

  it("aucun halo coloré derrière le contenu", () => {
    expect(css).not.toMatch(/rgba\(122, 92, 230, 0\.13\)|rgba\(214, 72, 92/);
  });

  it("l'illustration reste assez transparente pour le texte le plus discret, même sur un pixel blanc", () => {
    const opacity = Number(/opacity: ([0-9.]+)/.exec(lines(".sx-main > .backdrop img.on"))![1]);
    expect(opacity).toBeGreaterThan(0);
    const worst = `#${channels(token("page"))
      .map((v) => Math.round(v + opacity * (255 - v)).toString(16).padStart(2, "0"))
      .join("")}`;
    expect(contrast(token("muted"), worst)).toBeGreaterThanOrEqual(4.5);
  });

  it("les colonnes de l'écran Build ont le fond de la page", () => {
    expect(lines(".sx-builds, .sx-loadout")).toContain("background: var(--page)");
  });
});
