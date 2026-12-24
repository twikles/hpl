import { describe, expect, it } from "vitest";
import css from "./theme-source";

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

/** Corps de la dernière règle écrite pour exactement ce sélecteur. */
function body(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const all = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(new RegExp(`(?:^|[}{])\\s*${escaped}\\s*\\{([^{}]*)\\}`, "g"))];
  return all.at(-1)?.[1] ?? "";
}

describe("défauts visibles", () => {
  it("l'icône du poste choisi reste claire sur un fond seulement teinté", () => {
    expect(body(':is(.cp-roles, .sx-roles) [aria-pressed="true"] img.role-pos')).toContain("brightness(1.5)");
  });
  it("la note ouverte d'« En cours » n'est plus coupée par la carte", () => {
    expect(body(".hc:has(.hc-extra form)")).toContain("overflow: visible");
  });
  it("le choix du champion garde une marge", () => {
    expect(body(".palette.mu-picker")).toContain("padding: 12px");
  });
  it("sous la fenêtre minimale l'accueil défile ; à 1100x700 avec le bandeau il tient", () => {
    expect(body(".dashboard .dash-view")).toContain("min-height: 590px");
  });
  it("les icônes de voie sont centrées sur leur valeur", () => {
    expect(body(".dlanes li")).toContain("align-items: center");
  });
  it("la flèche d'écart reste ronde et centrée quelle que soit sa taille de texte", () => {
    expect(body(".arrow")).toContain("width: 1.34em");
    expect(body(".arrow")).toContain("height: 1.34em");
  });
  it("une synergie négative est rouge, même en tête de liste", () => {
    expect(body(".duo-syn.down")).toContain("color: var(--bad)");
    expect(css).not.toContain(".duo-syn.top");
  });
  it("la colonne de l'heure tient « ≈ +21 LP il y a 11 h » à toutes les tailles", () => {
    expect(body(".dashboard .dmatch")).toContain("grid-template-columns: 9.1em 3.6em minmax(0, 1fr) 4.6em");
    expect(body(".dashboard .dmatch-kda")).toContain("left: 0");
  });
  it("les filtres de la Collection tiennent leurs libellés les plus longs", () => {
    expect(body(".col-status")).toContain("grid-template-columns: repeat(3, auto)");
    expect(body(".col-status button")).toContain("padding: 0");
    expect(body(".col-roles .seg-group button")).toContain("white-space: nowrap");
    expect(body(".col-roles .seg-group button:first-of-type")).toContain("grid-column: 1 / -1");
  });
  it("le nom et le rang d'« En cours » ont un voile presque opaque derrière eux", () => {
    expect(body(".hc-shade")).toContain("color-mix(in srgb, var(--panel) 86%, transparent) 48px");
    expect(body(".hc-art .hc-rank")).toContain("color: var(--text2)");
  });
});
