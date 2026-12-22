import { fireEvent, render, screen } from "@testing-library/react";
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

  it("does not open when disabled", () => {
    render(<Harness disabled />);
    expect(box()).toBeDisabled();
  });
});
