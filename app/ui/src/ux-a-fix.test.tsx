// Comptes, recherches effacées, fenêtres et info-bulles : ce qui ne doit ni se
// perdre en silence, ni disparaître en partie.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { Versus } from "./components/live/PlayerCard";
import { sampleSettings, sampleState } from "./fixtures";
import type { AccountsState } from "./generated/AccountsState";
import { fakeBridge, sampleAccount, settingsPage, type FakeBridge } from "./testing";

const two: AccountsState = {
  accounts: [sampleAccount("Lavande"), sampleAccount("Pivoine")],
  active: { gameName: "Lavande", tagLine: "EUW" },
};
const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null });
const never = () => new Promise<never>(() => {});
const app = (bridge = fakeBridge(idle(), undefined, { accounts: two })): FakeBridge => {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
};
const recent = [
  { gameName: "Copain", tagLine: "EUW" },
  { gameName: "Mira", tagLine: "EUW" },
];
const stored = () => JSON.parse(localStorage.getItem("hpl.recentPlayers") ?? "[]");
const forget = () => screen.getByRole("button", { name: "Effacer les recherches récentes" });

beforeEach(() => localStorage.clear());

describe("comptes : une écriture par compte, aucune perdue", () => {
  it("retirer un second compte pendant le premier retrait", async () => {
    const bridge = app();
    bridge.removeAccount.mockImplementation(never);
    await userEvent.click(await screen.findByRole("button", { name: /Lavande/, expanded: false }));
    for (const name of ["Lavande#EUW", "Pivoine#EUW"]) {
      await userEvent.click(screen.getByRole("button", { name: `Retirer ${name}` }));
      await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    }
    expect(bridge.removeAccount).toHaveBeenCalledTimes(2);
  });

  it("réglages : dissocier un second compte pendant le premier, et le focus reste dans la liste", async () => {
    const bridge = app();
    bridge.removeAccount.mockImplementation(never);
    await userEvent.click(await screen.findByRole("button", { name: "Réglages" }));
    await settingsPage("Comptes");
    const unlink = (name: string) => screen.getByRole("button", { name: `Dissocier ${name}` });
    await userEvent.click(unlink("Lavande#EUW"));
    await userEvent.click(screen.getByRole("button", { name: "Confirmer" }));
    expect(unlink("Pivoine#EUW")).toHaveFocus();
    await userEvent.click(unlink("Pivoine#EUW"));
    await userEvent.click(screen.getByRole("button", { name: "Confirmer" }));
    expect(bridge.removeAccount).toHaveBeenCalledTimes(2);
  });
});

describe("recherches effacées", () => {
  it("Ctrl+Z dans la recherche les remet", async () => {
    localStorage.setItem("hpl.recentPlayers", JSON.stringify(recent));
    app();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.click(forget());
    expect(stored()).toEqual([]);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(stored()).toEqual(recent);
    expect(forget()).toBeInTheDocument();
  });

  it("« Annuler » garde le champ au clavier", async () => {
    localStorage.setItem("hpl.recentPlayers", JSON.stringify(recent));
    app();
    await userEvent.keyboard("{Control>}k{/Control}");
    const field = document.querySelector(".palette-input");
    await userEvent.click(forget());
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(field).toHaveFocus();
  });

  it("« Annuler » après réouverture : la liste ouverte suit, les recherches plus récentes restent", async () => {
    localStorage.setItem("hpl.recentPlayers", JSON.stringify(recent));
    app();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.click(forget());
    await userEvent.keyboard("{Escape}");
    localStorage.setItem("hpl.recentPlayers", JSON.stringify([{ gameName: "Neuf", tagLine: "EUW" }]));
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(stored().map((r: { gameName: string }) => r.gameName)).toEqual(["Neuf", "Copain", "Mira"]);
    expect(within(screen.getByRole("listbox")).getByText(/Copain/)).toBeInTheDocument();
  });
});

describe("fenêtres", () => {
  it("un clic à côté du rapport ne perd pas le texte", async () => {
    app();
    await userEvent.click(await screen.findByRole("button", { name: /État de HPL/ }));
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Que s'est-il passé ?" }), "ça coince");
    await userEvent.click(document.querySelector(".report-veil")!);
    expect(screen.getByRole("textbox", { name: "Que s'est-il passé ?" })).toHaveValue("ça coince");
    expect(screen.getByRole("dialog", { name: "Signaler un problème" })).not.toHaveClass("ui-closing");
    expect(document.querySelector(".report-veil")).not.toHaveClass("ui-closing");
  });

  it("premier lancement : Échap ferme même quand le focus est retombé sur la page", async () => {
    app(fakeBridge(idle(), sampleSettings({ onboardingDone: false })));
    await screen.findByRole("dialog", { name: /Bienvenue/ });
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Bienvenue/ })).toBeNull());
  });
});

describe("cartes de joueur (chargement et partie en cours)", () => {
  // Fenêtre de chargement sans couche d'info-bulles, et couche coupée en partie : l'info-bulle reste native.
  it("gardent leur explication au survol", () => {
    render(<Versus sides={[{ label: "Alliés", foe: false, hint: "Équipe bleue", cards: null, details: null }]} />);
    expect(screen.getByRole("heading", { name: "Alliés" })).toHaveAttribute("title", "Équipe bleue");
  });
});
