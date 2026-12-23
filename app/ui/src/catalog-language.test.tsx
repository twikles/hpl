import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleCatalog, sampleSettings } from "./fixtures";
import { useCatalog } from "./player";
import { fakeBridge } from "./testing";

afterEach(() => vi.useRealTimers());

describe("catalogue et langue", () => {
  it("redemande tant que les noms sont dans l'autre langue, puis s'arrête", async () => {
    vi.useFakeTimers();
    const bridge = fakeBridge(null, sampleSettings());
    bridge.getCatalog.mockResolvedValueOnce({ ...sampleCatalog(), language: "en" }).mockResolvedValue({ ...sampleCatalog(), language: "fr" });
    const { result } = renderHook(() => useCatalog(bridge, true));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current?.language).toBe("en");
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current?.language).toBe("fr");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(bridge.getCatalog).toHaveBeenCalledTimes(2);
  });
});
