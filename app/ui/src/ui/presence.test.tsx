import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePresence } from "./presence";

const motion = (level: string) => {
  document.documentElement.dataset.motion = level;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.motion;
});

const mount = () => renderHook(({ value }: { value: string | null }) => usePresence(value), { initialProps: { value: "panneau" as string | null } });

describe("usePresence", () => {
  for (const level of ["reduced", "paused"]) {
    it(`retire tout de suite (${level})`, () => {
      motion(level);
      const { result, rerender } = mount();
      rerender({ value: null });
      expect(result.current).toEqual({ shown: null, closing: false });
    });
  }

  it("sans niveau posé, retire tout de suite", () => {
    const { result, rerender } = mount();
    rerender({ value: null });
    expect(result.current).toEqual({ shown: null, closing: false });
  });

  it("garde le contenu 150 ms quand les animations sont actives", () => {
    motion("full");
    const { result, rerender } = mount();
    expect(result.current).toEqual({ shown: "panneau", closing: false });
    rerender({ value: null });
    expect(result.current).toEqual({ shown: "panneau", closing: true });
    act(() => vi.advanceTimersByTime(149));
    expect(result.current.closing).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toEqual({ shown: null, closing: false });
  });

  it("une réouverture pendant la sortie l'annule", () => {
    motion("full");
    const { result, rerender } = mount();
    rerender({ value: null });
    act(() => vi.advanceTimersByTime(80));
    rerender({ value: "autre" });
    expect(result.current).toEqual({ shown: "autre", closing: false });
    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toEqual({ shown: "autre", closing: false });
    rerender({ value: null });
    act(() => vi.advanceTimersByTime(149));
    expect(result.current.closing).toBe(true);
  });

  it("une partie qui commence pendant la sortie retire tout de suite", async () => {
    motion("full");
    const { result, rerender } = mount();
    rerender({ value: null });
    await act(async () => motion("paused"));
    expect(result.current).toEqual({ shown: null, closing: false });
  });

  it("garde la valeur d'un objet recréé à chaque rendu", () => {
    motion("full");
    const { result, rerender } = renderHook(({ open }: { open: boolean }) => usePresence(open && { id: 1 }), { initialProps: { open: true } });
    rerender({ open: false });
    expect(result.current).toEqual({ shown: { id: 1 }, closing: true });
  });
});
