import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useDismiss } from "./dismiss";
import Modal from "./Modal";

/** Un menu dans une fenêtre. */
function Inside({ onClose, startOpen = false }: { onClose(): void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(open, [button, panel], () => setOpen(false));
  return (
    <Modal label="Fenêtre" onClose={onClose}>
      <button type="button" ref={button} onClick={() => setOpen(true)}>
        menu
      </button>
      {open && (
        <div ref={panel}>
          <button type="button">choix</button>
        </div>
      )}
      <p>texte</p>
    </Modal>
  );
}

/** Une fenêtre ouverte depuis un panneau. */
function Around({ onPanel }: { onPanel(): void }) {
  const [panelOpen, setPanel] = useState(true);
  const [modal, setModal] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(panelOpen, [panel], () => {
    onPanel();
    setPanel(false);
  });
  if (!panelOpen) return null;
  return (
    <div ref={panel}>
      <button type="button" onClick={() => setModal(true)}>
        ouvrir
      </button>
      {modal && (
        <Modal label="Fenêtre" onClose={() => setModal(false)}>
          <button type="button">dedans</button>
        </Modal>
      )}
    </div>
  );
}

const choice = () => screen.queryByRole("button", { name: "choix" });
const dialog = () => screen.queryByRole("dialog");
const lose = () => (document.activeElement as HTMLElement).blur();

describe("menu dans une fenêtre", () => {
  for (const startOpen of [false, true]) {
    it(`Échap ferme le menu, puis la fenêtre (${startOpen ? "montés ensemble" : "ouvert ensuite"})`, async () => {
      const onClose = vi.fn();
      render(<Inside onClose={onClose} startOpen={startOpen} />);
      if (!startOpen) await userEvent.click(screen.getByRole("button", { name: "menu" }));
      choice()!.focus();
      await userEvent.keyboard("{Escape}");
      expect(choice()).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "menu" })).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  }

  it("focus retombé sur la page : Échap ferme le menu seul", async () => {
    const onClose = vi.fn();
    render(<Inside onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "menu" }));
    lose();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(choice()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("un clic dans la fenêtre hors du menu ferme le menu", async () => {
    render(<Inside onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "menu" }));
    await userEvent.click(screen.getByText("texte"));
    expect(choice()).not.toBeInTheDocument();
    expect(dialog()).toBeInTheDocument();
  });
});

describe("focus retombé sur la page", () => {
  it("Tab revient dans la fenêtre", () => {
    render(
      <>
        <button type="button">derrière</button>
        <Modal label="Fenêtre" onClose={() => {}}>
          <button type="button">premier</button>
          <button type="button">dernier</button>
        </Modal>
      </>,
    );
    lose();
    expect(fireEvent.keyDown(document.body, { key: "Tab" })).toBe(false);
    expect(screen.getByRole("button", { name: "premier" })).toHaveFocus();
    lose();
    fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "dernier" })).toHaveFocus();
  });
});

describe("fenêtre ouverte depuis un panneau", () => {
  const open = async (onPanel: () => void) => {
    render(<Around onPanel={onPanel} />);
    await userEvent.click(screen.getByRole("button", { name: "ouvrir" }));
  };

  it("un clic dans la fenêtre ou sur son voile ne ferme pas le panneau", async () => {
    const onPanel = vi.fn();
    await open(onPanel);
    await userEvent.click(screen.getByRole("button", { name: "dedans" }));
    expect(dialog()).toBeInTheDocument();
    await userEvent.click(dialog()!.parentElement!);
    expect(dialog()).not.toBeInTheDocument();
    expect(onPanel).not.toHaveBeenCalled();
    await userEvent.click(document.body);
    expect(onPanel).toHaveBeenCalledTimes(1);
  });

  it("Échap ferme la fenêtre seule, même focus retombé sur la page", async () => {
    const onPanel = vi.fn();
    await open(onPanel);
    lose();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dialog()).not.toBeInTheDocument();
    expect(onPanel).not.toHaveBeenCalled();
  });
});
