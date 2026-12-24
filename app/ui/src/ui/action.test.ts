import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAction } from "./action";

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((ok, ko) => {
    resolve = ok;
    reject = ko;
  });
  return { promise, resolve, reject };
}

describe("useAction", () => {
  it("un second appel pendant le premier est ignoré", async () => {
    const d = deferred();
    const run = vi.fn((_name: string) => d.promise);
    const { result } = renderHook(() => useAction(run));
    act(() => {
      result.current.run("a");
      result.current.run("b");
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("a");
    expect(result.current.busy).toBe(true);
    await act(async () => d.resolve());
    expect(result.current.busy).toBe(false);
    act(() => result.current.run("c"));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("redevient disponible après un échec, sans rejet non traité", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deferred();
    const { result } = renderHook(() => useAction(() => d.promise));
    act(() => result.current.run());
    await act(async () => d.reject(new Error("réseau")));
    expect(result.current.busy).toBe(false);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("un échec synchrone ne bloque pas le bouton", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn((): Promise<void> => {
      throw new Error("tout de suite");
    });
    const { result } = renderHook(() => useAction(run));
    await act(async () => result.current.run());
    await act(async () => result.current.run());
    expect(run).toHaveBeenCalledTimes(2);
    expect(result.current.busy).toBe(false);
    log.mockRestore();
  });

  it("ne touche plus à l'état après la fermeture de l'écran", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deferred();
    const { result, unmount } = renderHook(() => useAction(() => d.promise));
    act(() => result.current.run());
    unmount();
    await act(async () => d.resolve());
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
