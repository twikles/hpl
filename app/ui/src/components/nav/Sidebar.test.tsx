import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TABS } from "../../tabs";
import Sidebar from "./Sidebar";
import * as accounts from "../../account";
import { BridgeContext } from "../../bridge";
import { fakeBridge } from "../../testing";

describe("menu latéral", () => {
  it("génère une entrée par ligne du registre, dans sa section", () => {
    render(<Sidebar tab="selection" onTab={() => {}} />);
    const items = screen.getAllByRole("button").filter((b) => b.classList.contains("nav-item"));
    expect(items).toHaveLength(TABS.filter((d) => !("hidden" in d && d.hidden)).length);
    expect(screen.queryByRole("button", { name: "Champion" })).toBeNull();
    const names = (group: string) => within(screen.getByRole("group", { name: group })).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names("HPL")).toEqual(["Tableau de bord", "Tier list & Builds", "Classements", "Matchups", "Comparateur", "Data Studio"]);
    expect(names("Joueurs")).toEqual(["Historique", "Collection"]);
    expect(within(screen.getByRole("group", { name: "Partie" })).getByRole("button", { name: "Sélection" })).toBeInTheDocument();
  });

  it("masque les sections sans écran livré", () => {
    render(<Sidebar tab="selection" onTab={() => {}} />);
    expect(screen.queryByRole("group", { name: "Cercle" })).toBeNull();
  });

  it("marque l'écran actif", () => {
    render(<Sidebar tab="history" onTab={() => {}} />);
    expect(screen.getByRole("button", { name: "Historique" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: "Joueur" })).toBeNull();
  });

  it("se parcourt aux flèches haut/bas et s'active avec Entrée", async () => {
    const onTab = vi.fn();
    render(<Sidebar tab="selection" onTab={onTab} />);
    screen.getByRole("button", { name: "Tier list & Builds" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Classements" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Matchups" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Comparateur" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Data Studio" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Sélection" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onTab).toHaveBeenCalledWith("selection");
  });

  it("se replie en icônes sans perdre les noms accessibles", async () => {
    render(<Sidebar tab="selection" onTab={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Replier le menu" }));
    expect(screen.getByRole("navigation", { name: "Navigation" })).toHaveClass("collapsed");
    expect(screen.getByRole("button", { name: "Historique" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Déplier le menu" })).toHaveAttribute("aria-expanded", "false");
  });

  it("ArrowUp depuis la première entrée ou depuis la bascule va à la dernière", async () => {
    render(<Sidebar tab="selection" onTab={() => {}} />);
    const items = screen.getAllByRole("button").filter((b) => b.classList.contains("nav-item"));
    const last = items[items.length - 1];
    items[0].focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(last).toHaveFocus();
    screen.getByRole("button", { name: "Replier le menu" }).focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(last).toHaveFocus();
    screen.getByRole("button", { name: "Replier le menu" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(items[0]).toHaveFocus();
  });
});

describe("menu : rappel du compte", () => {
  it("le nom sous « Tableau de bord » ouvre le profil", async () => {
    const onProfile = vi.fn();
    const account = { riotId: { gameName: "Kayle", tagLine: "1231" } };
    vi.spyOn(accounts, "useAccounts").mockReturnValue({ active: account, state: null, pickerOpen: false, setPickerOpen: () => {}, revision: 0 } as never);
    render(
      <BridgeContext.Provider value={fakeBridge(null)}>
        <Sidebar tab="home" onTab={() => {}} onProfile={onProfile} />
      </BridgeContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir le profil de Kayle#1231" }));
    expect(onProfile).toHaveBeenCalledWith(account.riotId);
    vi.restoreAllMocks();
  });
});
