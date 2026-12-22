import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TopProgress from "./components/TopProgress";
import { trackBridge } from "./bridge/activity";
import type { Bridge } from "./bridge";

/** `getHome` without its arguments: only the pending count matters here. */
const home = (a: { bridge: Bridge }) => (a.bridge.getHome as () => Promise<unknown>)();

describe("loading bar", () => {
  afterEach(() => vi.useRealTimers());

  const slow = () => {
    let done: (v: unknown) => void = () => {};
    const base = { getHome: () => new Promise((r) => (done = r)), onState: () => () => {} } as unknown as Bridge;
    return { activity: trackBridge(base), finish: () => done(null) };
  };

  it("counts the calls still waiting, subscriptions aside", async () => {
    const { activity, finish } = slow();
    const call = home(activity);
    activity.bridge.onState(() => {});
    expect(activity.pending()).toBe(1);
    finish();
    await call;
    expect(activity.pending()).toBe(0);
  });

  it("counts a failed call as finished", async () => {
    const base = { getHome: () => Promise.reject(new Error("x")) } as unknown as Bridge;
    const activity = trackBridge(base);
    await expect(home(activity)).rejects.toThrow("x");
    expect(activity.pending()).toBe(0);
  });

  it("shows after a screen change until its calls are done, and ignores later ones", async () => {
    vi.useFakeTimers();
    const { activity, finish } = slow();
    const view = render(<TopProgress activity={activity} screenKey="a" />);
    void home(activity);
    view.rerender(<TopProgress activity={activity} screenKey="b" />);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    await act(async () => finish());
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(screen.queryByRole("progressbar")).toBeNull();
    // A background poll does not bring it back.
    await act(async () => void home(activity));
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
