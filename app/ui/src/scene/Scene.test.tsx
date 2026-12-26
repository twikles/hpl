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
import { applyHue, hueOf, setScene, useScene } from "./store";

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
