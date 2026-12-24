import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Tips, { tip } from "./Tips";
import controls from "../styles/controls.css?raw";

beforeEach(() => {
  vi.useFakeTimers();
  render(
    <>
      <Tips />
      <button type="button" aria-label="Recharger" {...tip("Recharger")}>
        <span>x</span>
      </button>
      <button type="button" {...tip("Relit le rang et les dernières parties")}>
        Actualiser
      </button>
      <p>ailleurs</p>
    </>,
  );
});
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.motion;
});

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const bubble = () => screen.queryByRole("tooltip");
const icon = () => screen.getByRole("button", { name: "Recharger" });
const text = () => screen.getByRole("button", { name: "Actualiser" });

describe("info-bulles", () => {
  it("tip() ne pose rien sans texte", () => {
    expect(tip(null)).toEqual({});
    expect(tip("")).toEqual({});
    expect(tip("a")).toEqual({ "data-tip": "a" });
  });

  it("attend 300 ms au survol, part quand la souris sort", () => {
    fireEvent.pointerOver(icon().firstElementChild!);
    wait(299);
    expect(bubble()).not.toBeInTheDocument();
    wait(1);
    expect(bubble()).toHaveTextContent("Recharger");
    fireEvent.pointerOver(screen.getByText("ailleurs"));
    expect(bubble()).not.toBeInTheDocument();
  });

  it("apparaît tout de suite au clavier, se ferme à Échap", () => {
    fireEvent.keyDown(document.body, { key: "Tab" });
    fireEvent.focusIn(text());
    expect(bubble()).toHaveTextContent("Relit le rang");
    fireEvent.keyDown(text(), { key: "Escape" });
    expect(bubble()).not.toBeInTheDocument();
  });

  it("un focus donné par la souris n'ouvre rien, un clic ou un défilement ferme", () => {
    fireEvent.pointerDown(text());
    fireEvent.focusIn(text());
    expect(bubble()).not.toBeInTheDocument();
    for (const close of [() => fireEvent.pointerDown(text()), () => fireEvent.scroll(window)]) {
      fireEvent.pointerOver(screen.getByText("ailleurs"));
      fireEvent.pointerOver(text());
      wait(300);
      expect(bubble()).toBeInTheDocument();
      close();
      expect(bubble()).not.toBeInTheDocument();
    }
  });

  it("ne décrit l'élément que si le texte dit plus que son nom", () => {
    fireEvent.pointerOver(icon());
    wait(300);
    expect(icon()).not.toHaveAttribute("aria-describedby");
    fireEvent.pointerOver(text());
    wait(300);
    expect(text()).toHaveAttribute("aria-describedby", bubble()!.id);
    fireEvent.pointerOver(screen.getByText("ailleurs"));
    expect(text()).not.toHaveAttribute("aria-describedby");
  });

  it("bascule dessous faute de place et reste dans la fenêtre", () => {
    const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON() {} }) as DOMRect;
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("ui-tip") ? box(0, 0, 200, 30) : box(window.innerWidth - 30, 4, 24, 24);
    });
    fireEvent.pointerOver(text());
    wait(300);
    expect(bubble()).toHaveAttribute("data-side", "bottom");
    expect(bubble()!.style.top).toBe("36px");
    expect(bubble()!.style.left).toBe(`${window.innerWidth - 204}px`);
    rects.mockRestore();
  });

  it("restent disponibles pendant une partie, comme les anciens title", async () => {
    await act(async () => void (document.documentElement.dataset.motion = "paused"));
    fireEvent.pointerOver(text());
    wait(300);
    expect(bubble()).toHaveTextContent("Relit le rang");
    fireEvent.pointerOver(screen.getByText("ailleurs"));
    fireEvent.keyDown(document.body, { key: "Tab" });
    fireEvent.focusIn(icon());
    expect(bubble()).toHaveTextContent("Recharger");
  });

  it("se ferment au début d'une partie ; en partie, seules les notifications sont masquées", async () => {
    fireEvent.pointerOver(text());
    wait(300);
    await act(async () => void (document.documentElement.dataset.motion = "paused"));
    expect(bubble()).not.toBeInTheDocument();
    const hidden = controls.split("}").filter((r) => /display: none/.test(r) && r.includes('data-motion="paused"')).join();
    expect(hidden).toContain(".ui-toasts");
    expect(hidden).not.toContain(".ui-tip");
  });
});
