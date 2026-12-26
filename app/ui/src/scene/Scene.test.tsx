import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mainStyles from "../main-styles?raw";
import overlay from "../overlay/Overlay?raw";
import overlayEdit from "../overlay/OverlayEdit?raw";
import app from "../App?raw";
import Scene from "./Scene";
import overlayCss from "../overlay/overlay.css?raw";
import theme from "../theme.css?raw";
import pages from "./pages.css?raw";
import screens from "./screens.css?raw";
import sceneCss from "./scene.css?raw";
import tools from "./tools.css?raw";
import windows from "./windows.css?raw";
import { setLite } from "../motion";
import { applyHue, hueOf, setScene, tintOf, useScene } from "./store";

const images = () => [...document.querySelectorAll<HTMLImageElement>(".scene img")];
const root = document.documentElement.style;
/** Une image unie, telle que le canevas la rendrait. */
const painted = (r: number, g: number, b: number) =>
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: () => {},
    getImageData: () => ({ data: Array.from({ length: 32 * 18 }, () => [r, g, b, 255]).flat() }),
  } as never);

beforeEach(() => {
  setScene({ url: null, side: "veil" });
  applyHue({ h: 260, c: 0.2 });
});
afterEach(() => void vi.restoreAllMocks());

describe("la scène", () => {
  it("s'effacer est immédiat : sans ses dégradés, l'image en fondu passerait à pleine lumière", () => {
    expect(sceneCss).toContain('[data-motion="full"] .scene:not(.veil) img { transition: opacity');
    expect(sceneCss).not.toContain('[data-motion="full"] .scene img { transition');
  });

  it("l'image chargée donne sa teinte à l'interface", () => {
    painted(200, 30, 30);
    render(<Scene />);
    act(() => setScene({ url: "https://ddragon.leagueoflegends.com/a.jpg", side: "wide" }));
    expect(images()[0]).toHaveAttribute("crossorigin", "anonymous");
    fireEvent.load(images()[0]!);
    const hue = ((Number(root.getPropertyValue("--hue")) % 360) + 360) % 360;
    expect(hue).toBeGreaterThan(10);
    expect(hue).toBeLessThan(45);
    expect(Number(root.getPropertyValue("--chr"))).toBe(1);
  });

  it("la teinte d'une image déjà lue ne se relit pas", () => {
    const read = painted(200, 30, 30);
    const url = "https://ddragon.leagueoflegends.com/deja.jpg";
    const first = tintOf(url, new Image());
    expect(tintOf(url, new Image())!.h).toBeCloseTo(first!.h, 0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("mode léger : pas d'image voilée derrière une page, teinte fixe", () => {
    painted(200, 30, 30);
    act(() => setLite(true));
    render(<Scene />);
    act(() => setScene({ url: "https://ddragon.leagueoflegends.com/l.jpg", side: "veil" }));
    expect(images()).toHaveLength(0);
    act(() => setScene({ side: "right" }));
    fireEvent.load(images()[0]!);
    expect(root.getPropertyValue("--hue")).toBe("260");
    act(() => setLite(false));
  });

  it("une image sans couleur garde le violet de HPL", () => {
    painted(90, 90, 90);
    expect(hueOf(new Image())).toEqual({ h: 260, c: 0.2 });
  });

  it("la teinte tourne par le plus court chemin", () => {
    applyHue({ h: 350, c: 1 });
    applyHue({ h: 10, c: 1 });
    const hue = Number(root.getPropertyValue("--hue"));
    expect(((hue % 360) + 360) % 360).toBe(10);
    expect(Math.abs(hue)).toBeLessThanOrEqual(720);
  });

  it("image refusée : retentée sans lecture de couleur, puis retirée ; la teinte ne bouge pas", () => {
    const read = painted(200, 30, 30);
    render(<Scene />);
    act(() => setScene({ url: "https://ddragon.leagueoflegends.com/b.jpg" }));
    fireEvent.error(images()[0]!);
    expect(images()[0]).not.toHaveAttribute("crossorigin");
    fireEvent.load(images()[0]!);
    expect(read).not.toHaveBeenCalled();
    fireEvent.error(images()[0]!);
    expect(images()).toHaveLength(0);
    expect(root.getPropertyValue("--hue")).toBe(String(Math.round(Number(root.getPropertyValue("--hue")))));
  });

  it("skin sans image : celle du champion à la place", () => {
    const at = (n: number) => `https://ddragon.leagueoflegends.com/cdn/img/champion/centered/Ahri_${n}.jpg`;
    painted(200, 30, 30);
    render(<Scene />);
    const refuse = () => {
      fireEvent.error(images().at(-1)!);
      fireEvent.error(images().at(-1)!);
    };
    act(() => setScene({ url: at(8) }));
    refuse();
    expect(images().map((i) => i.src)).toEqual([at(0)]);
    fireEvent.load(images()[0]!);
    expect(images()[0]).toHaveClass("on");
    // Déjà affichée : elle revient telle quelle.
    act(() => setScene({ url: at(9) }));
    refuse();
    expect(images().map((i) => i.src)).toEqual([at(0)]);
    expect(images()[0]).toHaveClass("on");
    refuse();
    expect(images()).toHaveLength(0);
  });

  it("revenir sur une image encore montée la remontre, avec sa teinte, et l'autre ne la prend plus", () => {
    const [A, B] = ["https://ddragon.leagueoflegends.com/A.jpg", "https://ddragon.leagueoflegends.com/B.jpg"];
    const at = (url: string) => images().find((i) => i.src === url)!;
    const hue = () => ((Number(root.getPropertyValue("--hue")) % 360) + 360) % 360;
    painted(200, 30, 30);
    render(<Scene />);
    act(() => setScene({ url: A }));
    fireEvent.load(at(A));
    const red = hue();
    painted(30, 60, 220);
    act(() => setScene({ url: B }));
    fireEvent.load(at(B));
    expect(hue()).not.toBe(red);
    act(() => setScene({ url: A }));
    expect(images().at(-1)!.src).toBe(A);
    expect(at(A)).toHaveClass("on");
    expect(hue()).toBe(red);
  });

  it("une image quittée avant d'être chargée ne donne pas sa teinte", () => {
    const [A, B] = ["https://ddragon.leagueoflegends.com/A2.jpg", "https://ddragon.leagueoflegends.com/B2.jpg"];
    painted(200, 30, 30);
    render(<Scene />);
    act(() => setScene({ url: A }));
    fireEvent.load(images()[0]!);
    const red = root.getPropertyValue("--hue");
    act(() => setScene({ url: B }));
    act(() => setScene({ url: A }));
    painted(30, 60, 220);
    fireEvent.load(images().find((i) => i.src === B)!);
    expect(root.getPropertyValue("--hue")).toBe(red);
    expect(images().at(-1)!.src).toBe(A);
    expect(images().at(-1)).toHaveClass("on");
  });

  it("une image survolée trop vite ne passe pas en scène", async () => {
    const Hover = ({ url }: { url: string }) => (useScene(url, "right", 40), null);
    const { rerender } = render(
      <>
        <Scene />
        <Hover url="https://ddragon.leagueoflegends.com/1.jpg" />
      </>,
    );
    rerender(
      <>
        <Scene />
        <Hover url="https://ddragon.leagueoflegends.com/2.jpg" />
      </>,
    );
    await waitFor(() => expect(images()).toHaveLength(1));
    expect(images()[0]!.src).toMatch(/2\.jpg$/);
  });
});

describe("deux écrans ne partagent pas une classe par accident", () => {
  // La fenêtre du fond d'accueil avait repris celle des étagères : la tier list prenait sa taille.
  it("une classe nue n'est mise en page que dans une feuille", () => {
    const owners = new Map<string, Set<string>>();
    for (const [file, css] of Object.entries({ screens, pages, tools, windows, scene: sceneCss })) {
      // Une feuille absente de `css.include` (vite.config.ts) arrive vide : rien ne serait vérifié.
      expect(css.length, file).toBeGreaterThan(1000);
      for (const [, selectors, body] of css.replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/(^|[;\s])display:/.test(body!)) continue;
        for (const sel of selectors!.split(",").map((x) => x.trim())) {
          if (/^\.[\w-]+$/.test(sel)) owners.set(sel, (owners.get(sel) ?? new Set()).add(file));
        }
      }
    }
    expect([...owners].filter(([, files]) => files.size > 1).map(([sel, files]) => `${sel} : ${[...files].join(", ")}`)).toEqual([]);
  });
});

describe("rien ne disparaît quand la fenêtre rétrécit", () => {
  /** Règles qui masquent un élément : `display: none` ou hors écran. */
  const hidden = [screens, pages].flatMap((css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /display:\s*none|clip-path/.test(m[2]!)).map((m) => m[1]!.trim()));

  it("la date des parties, la file et le bilan classé restent affichés", () => {
    expect(hidden.length).toBeGreaterThan(3);
    for (const part of [/\.mt time/, /\.pf-ranks \.label/, /\.rank-foot/, /\.rank-wr/]) expect(hidden.filter((sel) => part.test(sel))).toEqual([]);
  });
});

describe("les styles de la scène restent dans la fenêtre principale", () => {
  it("ni les styles communs ni l'overlay ne les chargent ; l'application, si", () => {
    for (const source of [mainStyles, overlay, overlayEdit]) expect(source).not.toMatch(/scene\//);
    expect(app).toContain('import "./scene/styles"');
  });

  it("l'aperçu des Réglages garde les couleurs de l'overlay réel", () => {
    const block = (css: string, at: string) => css.slice(css.indexOf(at), css.indexOf("}", css.indexOf(at)));
    const real = block(theme, ":root");
    const preview = block(pages, ".app .ov-preview {");
    const used = [...new Set([...overlayCss.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]!))];
    expect(used.length).toBeGreaterThan(5);
    const value = (css: string, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1];
    for (const name of used) expect(value(preview, name), name).toBe(value(real, name));
  });
});
