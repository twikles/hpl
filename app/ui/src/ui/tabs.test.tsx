import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useTabKeys } from "./tabs";

const NAMES = ["Un", "Deux", "Trois"];

function Tabs({ start = 0 }: { start?: number }) {
  const [active, setActive] = useState(start);
  const tab = useTabKeys(NAMES.length, active, setActive);
  return (
    <div role="tablist">
      {NAMES.map((name, i) => (
        <button key={name} type="button" role="tab" aria-selected={i === active} {...tab(i)}>
          {name}
        </button>
      ))}
    </div>
  );
}

const tab = (name: string) => screen.getByRole("tab", { name });

describe("useTabKeys", () => {
  it("un seul onglet dans l'ordre de tabulation, les flèches en boucle, Origine et Fin", async () => {
    render(<Tabs />);
    expect(NAMES.map((n) => tab(n).tabIndex)).toEqual([0, -1, -1]);
    await userEvent.tab();
    expect(tab("Un")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(tab("Deux")).toHaveFocus();
    expect(tab("Deux")).toHaveAttribute("aria-selected", "true");
    expect(tab("Deux").tabIndex).toBe(0);
    await userEvent.keyboard("{End}");
    expect(tab("Trois")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(tab("Un")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(tab("Trois")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(tab("Un")).toHaveFocus();
  });

  it("sans onglet choisi, le premier reste atteignable", () => {
    render(<Tabs start={-1} />);
    expect(NAMES.map((n) => tab(n).tabIndex)).toEqual([0, -1, -1]);
  });
});
