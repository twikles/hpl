import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import OffRift from "./components/selection/OffRift";
import { t } from "./i18n";

describe("ARAM et Arène", () => {
  it.each([
    ["aram", "aram.off"],
    ["arena", "aram.arena"],
  ] as const)("%s : un court message, aucun build ni import", (mode, key) => {
    render(<OffRift mode={mode} />);
    expect(screen.getByRole("status").textContent).toBe(t(key));
    expect(screen.queryByRole("button")).toBeNull();
  });
});
