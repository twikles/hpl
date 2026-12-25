import { act, within, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge, type FakeBridge } from "./testing";

const idle = (over: Partial<AppState> = {}) =>
  sampleState({ lcu: "connected", phase: "idle", queueId: null, selection: null, stats: null, ...over });

function setup(initial: AppState = idle()): FakeBridge {
  const bridge = fakeBridge(initial);
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
}

// L'écran courant est marqué dans le menu, ou sur la roue des réglages en haut.
const current = () => document.querySelector('.sidebar [aria-current="page"], header [aria-current="page"]')?.getAttribute("aria-label");
const go = (bridge: FakeBridge, over: Partial<AppState>) => act(() => bridge.emit(idle(over)));

/** Le profil s'ouvre par le rappel du compte, sous « Tableau de bord ». */
const openProfile = async () =>
  userEvent.click(await within(screen.getByRole("navigation", { name: "Navigation" })).findByRole("button", { name: /^Ouvrir le profil de/ }));

describe("bascule automatique", () => {
  it("ouvre sur l'Accueil, passe à la Sélection en champSelect puis revient", async () => {
    const bridge = setup();
    expect(await screen.findByRole("main", { name: "Tableau de bord" })).toBeInTheDocument();
    const seen: (string | null | undefined)[] = [];
    for (const phase of ["lobby", "matchmaking", "readyCheck"] as const) {
      go(bridge, { phase });
      seen.push(current());
    }
    expect(seen).toEqual(["Tableau de bord", "Tableau de bord", "Tableau de bord"]);
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    expect(current()).toBe("Sélection");
    go(bridge, { phase: "inProgress" });
    expect(current()).toBe("En cours");
    // Fin de partie : le Récap s'ouvre, et reste au retour au salon.
    go(bridge, { phase: "endOfGame" });
    expect(current()).toBe("Récap");
    go(bridge, { phase: "lobby" });
    expect(current()).toBe("Récap");
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    expect(current()).toBe("Sélection");
  });

  it("au lancement de la partie, passe à En cours, aussi après l'écran de chargement du client", async () => {
    const bridge = setup();
    await screen.findByRole("main", { name: "Tableau de bord" });
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    go(bridge, { phase: { other: "GameStart" } });
    go(bridge, { phase: "inProgress" });
    expect(current()).toBe("En cours");
  });

  it("une application ouverte en pleine partie arrive sur En cours", async () => {
    setup(idle({ phase: "inProgress" }));
    await screen.findByRole("button", { name: "En cours", current: "page" });
  });

  it("un état déjà en sélection au lancement ouvre la Sélection", async () => {
    setup(idle({ phase: "champSelect", lcu: "champ_select" }));
    expect(await screen.findByRole("button", { name: "Sélection", current: "page" })).toBeInTheDocument();
  });

  it("ne déplace pas quelqu'un qui est sur Réglages quand la sélection se termine, mais entre en sélection de force", async () => {
    const bridge = setup();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    await userEvent.click(screen.getByRole("button", { name: "Réglages" }));
    expect(current()).toBe("Réglages");
    go(bridge, { phase: "inProgress" });
    expect(current()).toBe("Réglages");
    await openProfile();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    expect(current()).toBe("Sélection");
  });

  it("une mise à jour de l'état dans la même phase ne rebascule pas", async () => {
    const bridge = setup();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    await openProfile();
    go(bridge, { phase: "champSelect", lcu: "champ_select", loading: true });
    expect(screen.getByRole("heading", { level: 1, name: "Profil" })).toBeInTheDocument();
  });

  it("une phase inconnue ne bouge rien", async () => {
    const bridge = setup();
    go(bridge, { phase: { other: "GameStart" } });
    expect(current()).toBe("Tableau de bord");
  });

  it("une phase inconnue pendant la sélection n'en sort pas, puis idle ramène à l'Accueil", async () => {
    const bridge = setup();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    go(bridge, { phase: { other: "GameStart" } });
    expect(current()).toBe("Sélection");
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    expect(current()).toBe("Sélection");
    go(bridge, { phase: "idle" });
    expect(current()).toBe("Tableau de bord");
  });

  it("retour arrière rapide champSelect, idle, champSelect", async () => {
    const bridge = setup();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    go(bridge, { phase: "idle" });
    expect(current()).toBe("Tableau de bord");
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    expect(current()).toBe("Sélection");
  });

  it("la sortie de sélection ne déplace pas quelqu'un parti sur Profil", async () => {
    const bridge = setup();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    await openProfile();
    go(bridge, { phase: "idle" });
    expect(screen.getByRole("heading", { level: 1, name: "Profil" })).toBeInTheDocument();
  });

  it("la fin de partie ne déplace pas quelqu'un parti sur Réglages", async () => {
    const bridge = setup();
    go(bridge, { phase: "inProgress" });
    await userEvent.click(screen.getByRole("button", { name: "Réglages" }));
    go(bridge, { phase: "endOfGame" });
    expect(current()).toBe("Réglages");
  });

  it("la fin de partie ouvre le Récap depuis la Sélection, même après une phase inconnue", async () => {
    const bridge = setup();
    go(bridge, { phase: "champSelect", lcu: "champ_select" });
    go(bridge, { phase: { other: "WaitingForStats" } });
    go(bridge, { phase: "endOfGame" });
    expect(current()).toBe("Récap");
  });

  it.each(["Historique", "Tier list & Builds", "En cours"])(
    "la fin de partie ne vole pas l'écran %s",
    async (name) => {
      const bridge = setup();
      go(bridge, { phase: "inProgress" });
      await userEvent.click(screen.getByRole("button", { name }));
      go(bridge, { phase: "endOfGame" });
      expect(current()).toBe(name);
    },
  );

  it("une partie TFT ne bascule pas sur le Récap", () => {
    const bridge = setup();
    for (const queueId of [1090, 1100, 1160, 1220]) {
      go(bridge, { phase: "inProgress", queueId });
      go(bridge, { phase: "endOfGame", queueId });
      expect(current()).toBe("Tableau de bord");
    }
    go(bridge, { phase: "inProgress", queueId: 420 });
    go(bridge, { phase: "endOfGame", queueId: 420 });
    expect(current()).toBe("Récap");
  });
});
