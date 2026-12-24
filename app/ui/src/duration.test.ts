import { describe, expect, it } from "vitest";
import { duration } from "./profile-format";

// Les événements d'une chronologie sont datés à la milliseconde : `atMs / 1000`.
describe("duration", () => {
  it("écrit des secondes entières, même pour un instant à la milliseconde", () => {
    expect(duration(197_533 / 1000)).toBe("3:17");
    expect(duration(485_387 / 1000)).toBe("8:05");
    expect(duration(59.999)).toBe("0:59");
  });
});
