import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast, type Toast } from "./Toasts";

let push: (toast: Toast) => void;
function Probe() {
  push = useToast();
  return <button type="button">ailleurs</button>;
}

beforeEach(() => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <Probe />
    </ToastProvider>,
  );
});
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.motion;
});

const show = (toast: Toast) => act(() => push(toast));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const has = (text: string) => screen.queryByText(text) !== null;

describe("notifications", () => {
  it("un succès s'annonce, ne prend pas le focus et part après 5 s", () => {
    screen.getByRole("button", { name: "ailleurs" }).focus();
    show({ kind: "success", text: "Enregistré" });
    expect(screen.getByRole("status")).toHaveTextContent("Enregistré");
    expect(screen.getByRole("button", { name: "ailleurs" })).toHaveFocus();
    wait(4999);
    expect(has("Enregistré")).toBe(true);
    wait(1);
    expect(has("Enregistré")).toBe(false);
  });

  it("une erreur est une alerte et reste jusqu'à sa fermeture", () => {
    show({ kind: "error", text: "Envoi impossible" });
    expect(screen.getByRole("alert")).toHaveTextContent("Envoi impossible");
    wait(60_000);
    expect(has("Envoi impossible")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fermer la notification" }));
    expect(has("Envoi impossible")).toBe(false);
  });

  it("avec une action : 8 s, et l'action ferme", () => {
    const run = vi.fn();
    show({ kind: "info", text: "Ami retiré", action: { label: "Annuler", run } });
    wait(7999);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(has("Ami retiré")).toBe(false);
  });

  it("le décompte s'arrête au survol et au focus", () => {
    show({ kind: "info", text: "Copié" });
    wait(4000);
    const item = screen.getByText("Copié").closest(".ui-toast")!;
    fireEvent.pointerEnter(item);
    wait(20_000);
    expect(has("Copié")).toBe(true);
    fireEvent.pointerLeave(item);
    act(() => screen.getByRole("button", { name: "Fermer la notification" }).focus());
    wait(20_000);
    expect(has("Copié")).toBe(true);
    act(() => screen.getByRole("button", { name: "ailleurs" }).focus());
    wait(999);
    expect(has("Copié")).toBe(true);
    wait(1);
    expect(has("Copié")).toBe(false);
  });

  it("trois au plus, et un même texte remplace au lieu de s'empiler", () => {
    for (const text of ["a", "b", "c", "d"]) show({ kind: "info", text });
    expect(["a", "b", "c", "d"].map(has)).toEqual([false, true, true, true]);
    show({ kind: "info", text: "c" });
    expect(screen.getAllByText("c")).toHaveLength(1);
    expect(document.querySelectorAll(".ui-toast")).toHaveLength(3);
  });

  it("pendant une partie, le décompte attend", async () => {
    show({ kind: "info", text: "Copié" });
    await act(async () => void (document.documentElement.dataset.motion = "paused"));
    wait(60_000);
    expect(has("Copié")).toBe(true);
    await act(async () => void (document.documentElement.dataset.motion = "full"));
    wait(5000);
    expect(screen.getByText("Copié").closest(".ui-toast")).toHaveClass("ui-closing");
    wait(150);
    expect(has("Copié")).toBe(false);
  });
});

describe("sans fournisseur", () => {
  it("ne fait rien", () => {
    render(<Probe />);
    expect(() => push({ kind: "info", text: "perdu" })).not.toThrow();
  });
});
