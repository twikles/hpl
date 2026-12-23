import { describe, expect, it, vi } from "vitest";
import { watchUiErrors } from "./ui-errors";

describe("watchUiErrors", () => {
  it("reports each error once, ten at most, and never fails itself", () => {
    const report = vi.fn(() => Promise.reject(new Error("no core")));
    const stop = watchUiErrors(report);
    const fire = (message: string) => window.dispatchEvent(new ErrorEvent("error", { message }));
    fire("boum");
    fire("boum");
    const rejected = new Event("unhandledrejection") as Event & { reason: unknown };
    rejected.reason = new Error("crac");
    window.dispatchEvent(rejected);
    expect(report.mock.calls).toEqual([["boum"], ["Error: crac"]]);
    for (let i = 0; i < 20; i++) fire(`erreur ${i}`);
    expect(report).toHaveBeenCalledTimes(10);
    stop();
    fire("après");
    expect(report).toHaveBeenCalledTimes(10);
  });
});
