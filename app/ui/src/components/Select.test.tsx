import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import Select from "./Select";

const OPTIONS = [
  { value: "iron", label: "Fer" },
  { value: "bronze", label: "Bronze" },
  { value: "silver", label: "Argent" },
];

function Harness({ onChange = () => {}, disabled = false }: { onChange?(v: string): void; disabled?: boolean }) {
  const [value, setValue] = useState("bronze");
  return (
    <>
      <Select label="Rang" value={value} options={OPTIONS} disabled={disabled} onChange={(v) => (setValue(v), onChange(v))} />
      <button type="button">ailleurs</button>
    </>
  );
}

const box = () => screen.getByRole("combobox", { name: "Rang" });
const key = (k: string) => fireEvent.keyDown(box(), { key: k });
const active = () => document.getElementById(box().getAttribute("aria-activedescendant") ?? "")?.textContent;

describe("drawn drop-down list", () => {
  it("shows the chosen option and ticks it in the list", () => {
    render(<Harness />);
    expect(box()).toHaveTextContent("Bronze");
    expect(box()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(box());
    expect(box()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("option", { name: "Bronze" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: "Fer" })).toHaveAttribute("aria-selected", "false");
  });

  it("chooses with the mouse and closes", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("option", { name: "Argent" }));
    expect(onChange).toHaveBeenCalledWith("silver");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box()).toHaveTextContent("Argent");
  });

  it("is driven entirely by the keyboard", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    key("ArrowDown");
    expect(active()).toBe("Bronze");
    key("ArrowDown");
    key("ArrowDown");
    expect(active()).toBe("Argent");
    key("Home");
    expect(active()).toBe("Fer");
    key("End");
    expect(active()).toBe("Argent");
    key("Enter");
    expect(onChange).toHaveBeenCalledWith("silver");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("jumps to a label by typing, and Escape leaves the value alone", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    key("Enter");
    key("f");
    expect(active()).toBe("Fer");
    key("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes on a click elsewhere or on Tab", () => {
    render(<Harness />);
    fireEvent.click(box());
    fireEvent.pointerDown(screen.getByRole("button", { name: "ailleurs" }));
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(box());
    key("Tab");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("ouvre vers le haut quand la place manque en dessous", () => {
    render(<Harness />);
    const at = (top: number) => () => ({ top, bottom: top + 34, left: 0, right: 150, width: 150, height: 34, x: 0, y: top, toJSON() {} }) as DOMRect;
    box().getBoundingClientRect = at(window.innerHeight - 74);
    fireEvent.click(box());
    expect(screen.getByRole("listbox")).toHaveAttribute("data-side", "top");
    fireEvent.click(box());
    box().getBoundingClientRect = at(100);
    fireEvent.click(box());
    expect(screen.getByRole("listbox")).toHaveAttribute("data-side", "bottom");
  });

  it("limite sa hauteur à la place offerte par la zone qui défile", () => {
    render(
      <div style={{ overflowY: "auto" }} data-testid="zone">
        <Harness />
      </div>,
    );
    const rect = (top: number, height: number) => () => ({ top, bottom: top + height, left: 0, right: 150, width: 150, height, x: 0, y: top, toJSON() {} }) as DOMRect;
    screen.getByTestId("zone").getBoundingClientRect = rect(0, 200);
    box().getBoundingClientRect = rect(80, 34);
    fireEvent.click(box());
    expect(screen.getByRole("listbox").style.maxHeight).toBe("78px");
  });

  it("s'efface en fondu quand les animations sont actives, sans rester cliquable", () => {
    vi.useFakeTimers();
    document.documentElement.dataset.motion = "full";
    render(<Harness />);
    fireEvent.click(box());
    key("Escape");
    expect(box()).toHaveAttribute("aria-expanded", "false");
    const list = document.querySelector(".sel-list")!;
    expect(list).toHaveClass("ui-closing");
    expect(list).toHaveAttribute("inert");
    act(() => void vi.advanceTimersByTime(150));
    expect(document.querySelector(".sel-list")).toBeNull();
    delete document.documentElement.dataset.motion;
    vi.useRealTimers();
  });

  it("does not open when disabled", () => {
    render(<Harness disabled />);
    expect(box()).toBeDisabled();
  });
});
