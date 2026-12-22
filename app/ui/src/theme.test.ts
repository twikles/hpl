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
