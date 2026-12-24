import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useDismiss } from "./dismiss";

function Menu({ name, onClose }: { name: string; onClose?(): void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(open, [button, panel], () => {
    onClose?.();
    setOpen(false);
  });
  return (
    <>
      <button type="button" ref={button} onClick={() => setOpen(true)}>
        {name}
      </button>
      {open && (
        <div ref={panel}>
          <button type="button">dans {name}</button>
        </div>
      )}
    </>
  );
}

const inside = (name: string) => screen.queryByRole("button", { name: `dans ${name}` });

describe("useDismiss", () => {
  it("ferme au clic dehors sans reprendre le focus", async () => {
    const onClose = vi.fn();
    render(
      <>
        <Menu name="A" onClose={onClose} />
        <button type="button">ailleurs</button>
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "A" }));
    await userEvent.click(inside("A")!);
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "ailleurs" }));
    expect(inside("A")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ailleurs" })).toHaveFocus();
  });

  it("ferme à Échap et rend le focus au bouton", async () => {
    render(<Menu name="A" />);
    await userEvent.click(screen.getByRole("button", { name: "A" }));
    inside("A")!.focus();
    await userEvent.keyboard("{Escape}");
    expect(inside("A")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A" })).toHaveFocus();
  });

  it("Échap ne ferme que le dernier ouvert", async () => {
    function Two() {
      const [, set] = useState(0);
      const a = useRef<HTMLDivElement>(null);
      const b = useRef<HTMLDivElement>(null);
      useDismiss(true, [a], () => {
        first();
        set(1);
      });
      useDismiss(true, [b], () => {
        second();
        set(2);
      });
      return (
        <>
          <div ref={a} />
          <div ref={b} />
        </>
      );
    }
    const first = vi.fn();
    const second = vi.fn();
    render(<Two />);
    await userEvent.keyboard("{Escape}");
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
