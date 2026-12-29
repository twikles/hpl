import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { MatchSummary } from "../../generated/MatchSummary";
import { useLoadSince } from "./usePlayerHistory";

const game = (id: string, at: number) => ({ matchId: id, gameCreation: at }) as MatchSummary;
const state = (matches: MatchSummary[]) => ({ matches, hasMore: true, loading: false, error: "", fill: vi.fn() });

it("demande la suite tant que le début du split n'est pas atteint", () => {
  const inside = state([game("a", 300), game("b", 200)]);
  const { rerender } = renderHook(({ h }) => useLoadSince(h, 100), { initialProps: { h: inside } });
  expect(inside.fill).toHaveBeenCalledWith(20);
  // La même page, sans rien de neuf, n'est pas redemandée.
  rerender({ h: { ...inside, loading: true } });
  rerender({ h: inside });
  expect(inside.fill).toHaveBeenCalledTimes(1);
});

it("s'arrête à la première partie d'avant, et ne fait rien sans date", () => {
  const past = state([game("a", 300), game("b", 50)]);
  renderHook(() => useLoadSince(past, 100));
  const unknown = state([game("a", 300)]);
  renderHook(() => useLoadSince(unknown, undefined));
  expect(past.fill).not.toHaveBeenCalled();
  expect(unknown.fill).not.toHaveBeenCalled();
});
