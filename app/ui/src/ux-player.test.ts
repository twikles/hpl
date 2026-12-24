import { describe, expect, it } from "vitest";
import { LIGHT_TOKENS, lightSheet } from "./light-theme";
import css from "./styles/player.css?raw";
import source from "./theme-source";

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

describe("détail et après-partie", () => {
  it("les noms de joueurs font 24 px sans déplacer les lignes", () => {
    expect(bodies("button.pg-name")).toContain("padding-block: 1.5px");
    expect(bodies("button.pg-name")).toContain("margin-block: -1.5px");
  });
  it("la barre de temps montre sa poignée au survol et au clavier", () => {
    expect(bodies(".pg-track:hover .pg-cursor")).toContain("stroke-width: 3");
    expect(bodies(".pg-track:has(input:focus-visible) .pg-cursor")).toContain("stroke-width: 3");
  });
  it("la liste des couches garde la taille de l'ancienne", () => {
    expect(bodies(".pg-layer .sel-button")).toContain("min-height: 28px");
  });
});

describe("info-bulles de l'application", () => {
  const files = import.meta.glob(["./components/{home,profile,match,postgame,lens,season}/**/*.tsx", "./screens/{Home,Profile,History,Recap,RecentChampions}.tsx", "!./**/*.test.tsx"], {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>;

  it("aucun élément du lot ne s'en remet à l'info-bulle native", () => {
    const native: string[] = [];
    for (const [name, source] of Object.entries(files)) {
      // Les composants (majuscule) ont leur propre prop `title` ; seuls les éléments HTML comptent.
      for (const m of source.matchAll(/\stitle=\{/g)) {
        const tag = [...source.slice(0, m.index).matchAll(/<([A-Za-z][\w.]*)/g)].at(-1)?.[1] ?? "";
        if (tag === tag.toLowerCase()) native.push(`${name} <${tag}>`);
      }
    }
    expect(Object.keys(files).length).toBeGreaterThan(40);
    expect(native).toEqual([]);
  });
});

describe("lisibilité en thème clair", () => {
  const lum = (hex: string) => {
    const [r, g, b] = hex.match(/\w\w/g)!.map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

  it("le ratio KDA de l'accueil atteint 4,5:1 sur une victoire comme sur une défaite", () => {
    // La dernière règle convertie l'emporte : c'est celle de cette feuille.
    const light = [...lightSheet(source).matchAll(/\.dmatch-kda b \{ color: (#[0-9a-f]{6});/g)].at(-1)![1]!;
    for (const row of [LIGHT_TOKENS["--win-bg"]!, LIGHT_TOKENS["--loss-bg"]!]) expect(contrast(light.slice(1), row.slice(1))).toBeGreaterThanOrEqual(4.5);
    // Une fonction de couleur propre au thème serait réécrite de travers à la construction.
    expect(plain).not.toContain("light-dark(");
  });
});

describe("plancher de 11 px de l'accueil", () => {
  it("ne rabaisse ni le nom du héros ni le titre du rang, plus grands que les autres titres", () => {
    expect(plain).not.toMatch(/\.dashboard \.dbox h2[\s,{]/);
    expect(bodies(".dashboard .dbox:not(.dhero, .drank) h2")).toContain("max(11px, 0.93em)");
  });
});
