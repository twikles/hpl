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
  it.each([".col-filters", ".phist-scroll", ".gd-matrix-scroll"])("%s has no vertical scroll of its own", (selector) => {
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
  it("never gets its text selected by a click, like the buttons", () => {
    expect(rules("button")).toContain("user-select: none");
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
    expect(css).toContain(".tl-grade.g-s { color: #c4a6ff; }");
  });
});

describe("ladder rows", () => {
  it("are 46px high on a 50px step", () => {
    // La dernière règle de hauteur l'emporte.
    expect([...css.matchAll(/\.lad-table tbody :is\(th, td\) \{ height: (\d+px)/g)].at(-1)?.[1]).toBe("46px");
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
    for (const block of [".page.selection > *", ".sx-center", ".col-wards", ".body > main > .st-layout", ".body > main > .dash-top ~ *"]) {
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

  it("bans de 40 au pas de 45, recherche de 320x40", () => {
    expect(rules(".sx-ban")).toContain(`width: ${d(40)}`);
    expect(rules(".sx-bans")).toContain(`gap: ${d(5)}`);
    expect(rules(".sx-search")).toContain(`width: ${d(320)}`);
  });

  it("radar de rayon 76", () => {
    // Le dessin fait 346 unités de large pour un rayon de 115 : 229 px donnent 76.
    expect(rules(".sx-radar")).toContain(`width: min(100%, ${d(229)})`);
  });

  it("fenêtre étroite : le radar garde des libellés lisibles ou les cache", () => {
    expect(css).toMatch(/@container \(max-width: 1000px\) \{[^}]*\.sx-radar text \{ display: none; \}/);
  });

  it("aux petites tailles : cibles d'au moins 24 px et texte d'au moins 10 px", () => {
    for (const s of [".sx-spells button"]) expect(rules(s), s).toContain(`width: max(24px, calc(36 * var(--d)))`);
    expect(rules(".sx-vs .sel-button")).toContain("min-width: 24px");
    expect(css).toMatch(/@container \(max-width: 1000px\) \{[^}]*\.sx-radar text \{ display: none; \}/);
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

  it("never truncates the home title", () => {
    expect(rules(".dashboard .dash-top h1")).toContain("flex: none");
  });
});

describe("small screen details", () => {
  it.each([
    [".gd-side tr.me .muted", "color: var(--text2)"],
    [".gd-side tr.me .gd-under", "color: var(--text2)"],
    [".dashboard .dpills button", "min-height: max(24px, 2.25em)"],
    ["button.gd-name", "padding-block: 4px"],
  ])("%s keeps %s", (selector, declaration) => {
    expect(rules(selector)).toContain(declaration);
  });
});
