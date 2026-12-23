import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { cachedBridge } from "./bridge/cache";
import { sampleSettings, sampleState } from "./fixtures";
import { START_TABS, startTab } from "./start-tabs";
import { fakeBridge, type FakeBridge } from "./testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const start = (bridge: FakeBridge) =>
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
const menu = () => screen.getByRole("navigation", { name: "Navigation" });
const me = () => within(menu()).findByRole("button", { name: "Ouvrir le profil de Lavande#EUW" });

describe("menu : le profil sous le tableau de bord", () => {
  it("avatar, nom et tag avec un trait en coude ; le clic ouvre mon profil", async () => {
    start(idle());
    const link = await me();
    expect(link.querySelector(".nav-elbow")).not.toBeNull();
    expect(link.querySelector(".nav-avatar")).not.toBeNull();
    expect(link).toHaveTextContent("Lavande#EUW");
    expect(link).not.toHaveAttribute("aria-current");
    await userEvent.click(link);
    expect(await screen.findByRole("heading", { level: 1, name: "Profil" })).toBeInTheDocument();
    expect(await me()).toHaveAttribute("aria-current", "page");
  });

  it("reste accessible menu replié", async () => {
    start(idle());
    await me();
    await userEvent.click(screen.getByRole("button", { name: "Replier le menu" }));
    expect(await me()).toBeInTheDocument();
  });

  it("plus d'onglet « Joueur », ni au menu ni à l'ouverture", async () => {
    start(idle());
    await me();
    expect(within(menu()).queryByRole("button", { name: "Joueur" })).toBeNull();
    expect(START_TABS.map((s) => s.id)).not.toContain("profile");
    expect(startTab("profile")).toBeUndefined();
  });

  it("sur mon propre profil, pas de retour « Mon profil »", async () => {
    start(idle());
    await userEvent.click(await me());
    await screen.findByRole("region", { name: "Amis" });
    expect(screen.queryByRole("button", { name: "← Mon profil" })).toBeNull();
  });

  it("la carte « Amis » est sur mon profil, avec un texte à jour", async () => {
    start(idle());
    await userEvent.click(await me());
    const card = await screen.findByRole("region", { name: "Amis" });
    expect(await within(card).findByText(/avec la recherche du haut, puis suis-le depuis son profil/)).toBeInTheDocument();
  });
});

describe("partout", () => {
  beforeEach(() => localStorage.clear());

  it("plus de pastille de connexion dans l'en-tête", async () => {
    start(idle());
    await me();
    expect(screen.queryByRole("img", { name: /^Client / })).toBeNull();
  });

  it("aucun bouton « Actualiser » : ni tableau de bord, ni profil, ni En cours", async () => {
    start(idle());
    await userEvent.click(await me());
    await screen.findByRole("region", { name: "Amis" });
    expect(screen.queryByRole("button", { name: "Actualiser" })).toBeNull();
    for (const tab of ["Tableau de bord", "En cours"]) {
      await userEvent.click(within(menu()).getByRole("button", { name: tab }));
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("button", { name: "Actualiser" })).toBeNull();
    }
  });

  it("« Recharger l'écran » redemande même une réponse encore récente", async () => {
    const base = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), sampleSettings({ serverUrl: "https://a.example" }));
    start(cachedBridge(base) as FakeBridge);
    await me();
    await userEvent.click(within(menu()).getByRole("button", { name: "Tier list & Builds" }));
    await screen.findByRole("table");
    const asked = base.getTierlist.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    await screen.findByRole("table");
    await new Promise((done) => setTimeout(done, 20));
    expect(base.getTierlist.mock.calls.length).toBe(asked + 1);
  });
});
