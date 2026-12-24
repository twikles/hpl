import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import Modal from "./Modal";

function Harness({ onClose }: { onClose?(): void }) {
  const [open, setOpen] = useState(false);
  const [inner, setInner] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Ouvrir
      </button>
      {open && (
        <Modal
          label="Fenêtre"
          initialFocus={field}
          onClose={() => {
            onClose?.();
            setOpen(false);
          }}
        >
          <button type="button" onClick={() => setInner(true)}>
            Dessus
          </button>
          <input ref={field} aria-label="champ" />
          <button type="button">Dernier</button>
          {inner && (
            <Modal label="Seconde" onClose={() => setInner(false)}>
              <button type="button">Dans la seconde</button>
            </Modal>
          )}
        </Modal>
      )}
    </>
  );
}

const open = async (onClose?: () => void) => {
  render(<Harness onClose={onClose} />);
  await userEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
  return screen.getByRole("dialog", { name: "Fenêtre" });
};

describe("Modal", () => {
  it("donne le focus, le garde dans la fenêtre, le rend à la fermeture par Échap", async () => {
    const box = await open();
    expect(box).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("textbox", { name: "champ" })).toHaveFocus();
    screen.getByRole("button", { name: "Dernier" }).focus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Dessus" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Dernier" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus();
  });

  it("se ferme au clic sur le voile, pas quand le clic a commencé dedans", async () => {
    const onClose = vi.fn();
    const box = await open(onClose);
    const veil = box.parentElement!;
    fireEvent.pointerDown(screen.getByRole("textbox"));
    fireEvent.click(veil);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(veil);
    fireEvent.click(veil);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("une fenêtre au-dessus se ferme seule", async () => {
    const onClose = vi.fn();
    await open(onClose);
    await userEvent.click(screen.getByRole("button", { name: "Dessus" }));
    expect(screen.getByRole("button", { name: "Dans la seconde" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Seconde" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Fenêtre" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Dessus" })).toHaveFocus();
  });

  it("Échap ferme même quand l'élément qui avait le focus a disparu", async () => {
    const onClose = vi.fn();
    await open(onClose);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("rend le focus dès le début de la sortie, et la sortie ne prend plus de clic", () => {
    const view = (closing: boolean) => (
      <>
        <button type="button">Ouvrir</button>
        {closing !== undefined && (
          <Modal label="Fenêtre" closing={closing} onClose={() => {}}>
            <button type="button">Dedans</button>
          </Modal>
        )}
      </>
    );
    render(<button type="button">Ouvrir</button>);
    screen.getByRole("button", { name: "Ouvrir" }).focus();
    const before = document.activeElement;
    const first = render(view(false));
    expect(screen.getByRole("button", { name: "Dedans" })).toHaveFocus();
    first.rerender(view(true));
    expect(document.activeElement).toBe(before);
    const veil = document.querySelector(".ui-veil")!;
    expect(veil).toHaveClass("ui-closing");
    expect(veil).toHaveAttribute("inert");
    first.rerender(view(false));
    expect(screen.getByRole("button", { name: "Dedans" })).toHaveFocus();
  });
});
