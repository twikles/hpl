import { describe, expect, it } from "vitest";
import css from "./theme-source";
import tauriConf from "../../src-tauri/tauri.conf.json?raw";

/** Declarations of every rule whose selector list contains `selector` exactly. */
const rules = (selector: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("}")
    .filter((r) => r.split("{")[0]!.split(",").some((s) => s.trim() === selector))
    .map((r) => r.split("{")[1] ?? "")
    .join(" ");

describe("common content widths", () => {
  it("declares the three widths once", () => {
    expect(css).toMatch(/--w-list: 1130px;/);
    expect(css).toMatch(/--w-detail: 1620px;/);
    expect(css).toMatch(/--w-settings: 1420px;/);
  });

  it.each(["tierlist", "champion", "ladder", "history", "matchups"])("gives %s the list width", (page) => {
    expect(rules(`.page.${page} > *`)).toContain("max-width: var(--w-list)");
  });

  it.each([".page.recap > *", ".page.live > *", ".page.profile > *", ".page.history > .gd"])("gives %s the detail width", (selector) => {
    expect(rules(selector)).toContain("max-width: var(--w-detail)");
  });

  it("gives the settings their own width", () => {
    expect(rules(".page.settings > *")).toContain("max-width: var(--w-settings)");
  });

  it("gives every page header the same fixed height and title size", () => {
    expect(rules(".app main .dash-top")).toContain("height: var(--head-h)");
    expect(rules(".app main .dash-top h1")).toContain("font-size: calc(var(--ui-size) * 2.57)");
  });
});

describe("one scrollbar per screen", () => {
  it.each([".col-filters", ".phist-scroll", ".gd-matrix-scroll", ".cp-desc"])("%s has no vertical scroll of its own", (selector) => {
    expect(rules(selector)).not.toMatch(/max-height|overflow(-y)?:\s*(auto|scroll)|[^-]height:/);
  });

  it("lets the tier table scroll with the content, never cut off", () => {
    expect(rules(".tl-scroll")).not.toContain("630px");
    const box = rules(".page.tierlist > .tl-box");
    // `hidden` would cut the rows, a box of its own would ignore the wheel in the margin.
    expect(box).not.toContain("overflow: hidden");
    expect(box).toContain("overflow: clip");
    expect(box).toContain("flex: none");
  });

  it("keeps the content from shifting when the scrollbar appears", () => {
    expect(rules(".body > main.page")).toContain("scrollbar-gutter: stable both-edges");
  });
});

describe("only the content scrolls", () => {
  // Without a positioned ancestor, the hidden texts (position: absolute) of a long
  // table escape its scroll box and lengthen the document: the whole app slides away.
  it.each([".body > main", ".tl-scroll"])("keeps hidden texts inside %s", (selector) => {
    expect(rules(selector)).toContain("position: relative");
  });

  it("never scrolls the document itself", () => {
    expect(rules("html")).toContain("overflow: hidden");
    expect(rules("body")).toContain("overflow: hidden");
  });
});

describe("content background", () => {
  it("is a plain dark surface: no halo, no grid", () => {
    const bg = rules(".body > main.dashboard");
    expect(bg).toContain("background: var(--page)");
    expect(bg).not.toMatch(/radial-gradient|48px 48px/);
  });
});

describe("menu", () => {
  it("writes its entries 12 % larger than before (1.1em)", () => {
    expect(rules(".app .sidebar .nav-item")).toContain("font-size: 1.23em");
  });

  it("draws the profile entry with a rounded elbow, a small rounded avatar and a light background", () => {
    expect(rules(".app .sidebar .nav-elbow")).toContain("border-bottom-left-radius");
    expect(rules(".app .sidebar .nav-avatar")).toContain("width: 21px");
    expect(rules('.app .sidebar button.nav-sub[aria-current="page"]')).toContain("background");
    expect(rules(".app .sidebar button.nav-sub:hover")).toContain("background");
  });

  it("never gets its text selected by a click, like the buttons", () => {
    for (const sel of [".app .sidebar", "button"]) expect(rules(sel)).toContain("user-select: none");
  });
});

describe("player profile rows", () => {
  it("shares the width with the records column instead of stretching the rows", () => {
    expect(rules(".pcols")).toContain("grid-template-columns: minmax(500px, 1fr) minmax(0, 1fr)");
  });

  it("writes a defeat with the same contrast as a win: the red background is enough", () => {
    expect(rules(".dmatch.loss")).toContain("color: var(--text)");
    expect(rules(".pmatch.loss")).toContain("color: var(--text)");
  });
});

describe("dashboard", () => {
  it("stacks the last games at the top, never spread over the column height", () => {
    const list = rules(".dashboard .dmatches");
    expect(list).toContain("justify-content: flex-start");
    expect(list).not.toContain("space-between");
  });

  it("gives the whole clip card to a single moment", () => {
    expect(rules(".dashboard .dmoments.solo")).toContain("grid-template-columns: minmax(0, 1fr)");
  });
});

describe("duo table", () => {
  it("gives the pair enough room to keep both names on one line", () => {
    expect(rules(".tl-box .tl-table.duo .c-champ")).toContain("width: 46%");
    expect(rules(".duo .c-champ .duo-champ")).toContain("white-space: nowrap");
  });
});

describe("champion page", () => {
  it("shows the tier as a bare coloured letter, everywhere", () => {
    expect(rules(".tl-grade")).not.toContain("clip-path");
    expect(rules(".tl-grade")).not.toContain("background");
    expect(css).toContain(":is(.tl-grade, .sx-grade).g-s { color: #c4a6ff; }");
  });
});

describe("ladder rows", () => {
  it("are 46px high on a 50px step", () => {
    // La dernière règle de hauteur l'emporte.
    expect([...css.matchAll(/\.lad-table tbody :is\(th, td\) \{ height: (\d+px)/g)].at(-1)?.[1]).toBe("46px");
    expect(rules(".lad-table")).toContain("border-spacing: 0 4px");
  });
});

describe("history and search", () => {
  it("keeps a defeat as readable as a win", () => {
    expect(rules(".match.loss")).toContain("color: var(--text)");
  });

  it("gives the search window the width of the reference", () => {
    expect(rules(".palette")).toContain("width: min(710px, 100%)");
  });
});

describe("waiting screens", () => {
  it("lay out Sélection like En cours: same page width, same narrow card", () => {
    expect(rules(".page.selection.waiting > *")).toContain("max-width: var(--w-detail)");
    expect(rules(".page.selection.waiting > .page-empty")).toContain("max-width: 720px");
    expect(rules(".page.live > .page-empty")).toContain("max-width: 720px");
  });
});

describe("content security policy", () => {
  it("lets the ward pictures of the local client through, without a new host", () => {
    expect(tauriConf).toContain("img-src 'self' data: https://ddragon.leagueoflegends.com;");
  });
});

describe("dropdowns above the content that follows", () => {
  it("never keeps transform or opacity after an animation has played", () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/animation(-fill-mode)?:[^;}]*\b(both|forwards)\b/);
  });

  it("lets no fade-in of a whole block keep a stacking context once it has played", () => {
    for (const block of [".page.selection > *", ".sx-center", ".mu-chips", ".col-wards", ".body > main > .st-layout", ".body > main > .dash-top ~ *"]) {
      expect(rules(block), block).toMatch(/animation: (fade-in|rise) [^;]*backwards;/);
    }
  });
});

describe("cards that may hold a dropdown", () => {
  it("do not keep a stacking context once they have risen", () => {
    for (const block of [".card", ".field"]) expect(rules(block), block).toMatch(/animation: rise [^;]*backwards;/);
  });
});

describe("sélection des champions : repère 1920x1032", () => {
  const d = (n: number) => `calc(${n} * var(--d))`;

  it("se mesure en pixels du repère, à l'échelle de la place disponible", () => {
    expect(rules(".body > main.page.selection:not(.waiting)")).toContain("overflow: hidden");
    expect(rules(".body > main.page.selection:not(.waiting)")).toContain("container-type: size");
    expect(rules(".sx-root")).toContain("--d: clamp(0.6px, min(calc(100cqw / 1679), calc(100cqh / 988)), 1.34px)");
  });

  it("trois colonnes 332 / reste / 266 sur toute la largeur, chacune défilant", () => {
    expect(rules(".sx-grid")).toContain(`grid-template-columns: minmax(200px, ${d(332)}) minmax(0, 1fr) minmax(170px, ${d(266)})`);
    expect(rules(".sx-grid > *")).toContain("overflow-y: auto");
    expect(css).not.toMatch(/\.sx-loadout \{ grid-column: 1 \/ -1/);
  });

  it("cartes de 127 px, écart 5, hautes de 190 ou 286 pendant le choix", () => {
    expect(rules(".sx-team")).toContain(`grid-template-columns: repeat(5, minmax(0, ${d(127)}))`);
    expect(rules(".sx-team")).toContain(`gap: ${d(5)}`);
    expect(rules(".sx-card")).toContain(`height: ${d(190)}`);
    expect(rules(".sx-root.choosing .sx-card")).toContain(`height: ${d(286)}`);
    // Pas de transition de hauteur (règle d'animation) : le bas apparaît en fondu.
    expect(rules(".sx-choice")).toContain("animation: fade-in 150ms var(--ease) backwards");
    expect(rules(".sx-card.hovering > img")).toContain("grayscale(1)");
  });

  it("bans de 40 au pas de 45, estimation de 743, boutons de rôle de 36, recherche de 320x40", () => {
    expect(rules(".sx-ban")).toContain(`width: ${d(40)}`);
    expect(rules(".sx-bans")).toContain(`gap: ${d(5)}`);
    expect(rules(".sx-estimate")).toContain(`width: min(${d(743)}`);
    expect(rules(".sx-roles button")).toContain(`width: max(24px, ${d(36)})`);
    expect(rules(".sx-search")).toContain(`width: ${d(320)}`);
  });

  it("radar de rayon 115 quand les cartes sont hautes, 76 quand elles sont basses", () => {
    // Le dessin fait 346 unités de large pour un rayon de 115 : 229 px donnent 76.
    expect(rules(".sx-root.choosing .sx-radar")).toContain(`width: min(100%, ${d(346)})`);
    expect(rules(".sx-radar")).toContain(`width: min(100%, ${d(229)})`);
  });

  it("en choix : trait à y 515 et ligne d'outils à 555", () => {
    expect(rules(".sx-root.choosing .sx-teams")).toContain(`padding-bottom: ${d(31)}`);
    expect(rules(".sx-choice")).toContain(`padding: ${d(20)} ${d(23)} 0`);
  });

  it("fenêtre étroite : la rangée des rôles passe à la ligne, le radar garde des libellés lisibles ou les cache", () => {
    expect(rules(".sx-pick")).toContain("flex-wrap: wrap");
    expect(css).toMatch(/@container \(max-width: 1000px\) \{[^}]*\.sx-radar text \{ display: none; \}/);
  });

  it("aux petites tailles : cibles d'au moins 24 px et texte d'au moins 10 px", () => {
    for (const s of [".sx-roles button", ".sx-spells button"]) expect(rules(s), s).toContain(`width: max(24px, calc(36 * var(--d)))`);
    expect(rules(".sx-vs .sel-button")).toContain("min-width: 24px");
    expect(css).toMatch(/@container \(max-width: 1000px\) \{[^}]*\.sx-radar text \{ display: none; \}\s*\.sx-root \{ font-size: 11\.5px; \}/);
  });

  it("respecte la réduction des animations", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sx-root \*[^{]*\{[^}]*(animation|transition): none/);
  });
});

describe("tier list: stuck filter bar", () => {
  const bar = ".page.tierlist > section.tl-bar";

  it("keeps the filters at the very top of the scrolling page, above the table", () => {
    expect(rules(bar)).toContain("position: sticky");
    expect(rules(bar)).toContain("top: calc(-1 * var(--head-pad))");
    expect(rules(bar)).toContain("z-index: 3");
    expect(rules(bar)).toContain("background: var(--page)");
  });

  it("pins the table header right under the filters", () => {
    expect(rules(".page.tierlist .tl-box .tl-table thead th")).toContain("top: calc(var(--tl-bar-h, 46px) - var(--head-pad))");
  });

  it("keeps a focused row clear of both stuck bands", () => {
    expect(rules(".body > main.page.tierlist")).toContain("scroll-padding-top: calc(var(--tl-bar-h, 46px) + 40px)");
  });
});

describe("unfavourable trend", () => {
  it("is red on the tile arrow and its figure, not grey", () => {
    expect(rules(".arrow.down")).toContain("background: #f07c86");
    expect(rules(".dtile-delta.down")).toContain("color: #f07c86");
  });
});

describe("audit des écrans", () => {

  it("le texte gris reste à 4,5:1 sur les lignes du récap", () => {
    expect(css).toMatch(/--muted: #928ea0;/);
  });
});

describe("sidebar and home head", () => {
  it("takes the account list out of the sidebar clipping", () => {
    expect(rules(".acc-pop")).toContain("position: fixed");
  });

  it("keeps the account name readable by assistive tech when the menu is collapsed", () => {
    expect(rules(".collapsed .acc-text")).not.toContain("display: none");
  });

  it("never truncates the home title", () => {
    expect(rules(".dashboard .dash-top h1")).toContain("flex: none");
  });

  it("gives the home row its own height while there is no profile", () => {
    expect(rules(".dashboard .dash-view:has(> .dash-state)")).toContain("grid-template-rows: var(--head-h) minmax(0, 1fr) auto");
  });
});

describe("selection estimate note", () => {
  it("never cuts the disclaimer", () => {
    expect(rules(".sx-estimate small")).not.toContain("nowrap");
  });
});

describe("small screen details", () => {
  it.each([
    [".gd-side tr.me .muted", "color: var(--text2)"],
    [".gd-side tr.me .gd-under", "color: var(--text2)"],
    [".app .sidebar .nav-title", "font-size: max(10.5px, 0.86em)"],
    [".sidebar .nav-toggle", "min-height: 24px"],
    [".dashboard .dpills button", "min-height: max(24px, 2.25em)"],
    ["button.gd-name", "padding-block: 4px"],
    [".sx-builds .pro-source p", "display: inline"],
  ])("%s keeps %s", (selector, declaration) => {
    expect(rules(selector)).toContain(declaration);
  });

  it("tightens the sidebar on short windows so the account card stays in view", () => {
    expect(css).toMatch(/@media \(max-height: 760px\) \{\s*\.app \.sidebar \{/);
  });
});
