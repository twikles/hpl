import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { cachedBridge } from "../bridge/cache";
import { sampleDraft, sampleSettings, sampleState } from "../fixtures";
import Nav from "./Nav";
import { START_TABS, startTab } from "../start-tabs";
import { TABS } from "../tabs";
import { fakeBridge, navItem, openMyProfile, openScreen, shownScreen, withTierTable, type FakeBridge } from "../testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const start = (bridge: FakeBridge = idle()) =>
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
const nav = () => screen.getByRole("navigation", { name: "Navigation" });
const more = () => within(nav()).getAllByRole("button").find((b) => b.hasAttribute("aria-expanded"))!;
const press = (name: string) => within(nav()).getByRole("button", { name });

beforeEach(() => localStorage.clear());

describe("barre du haut", () => {
  it("chaque écran du registre a une entrée, une seule ; la Sélection seulement pendant une sélection", async () => {
    const bridge = idle();
    start(bridge);
    const main = () => [...nav().querySelectorAll(":scope > .kn-tab")].map((b) => b.textContent);
    expect(main()).toEqual(["Accueil", "Tier list", "Historique", "Collection"]);
    await userEvent.click(more());
    await within(nav()).findByRole("button", { name: /^Mon profil : / });
    const menu = [...nav().querySelectorAll(".kn-menu button")].map((b) => b.textContent);
    expect(menu).toEqual(["Mon profil", "Mon Lens", "Classements", "Comparateur", "Data Studio", "En cours", "Récap"]);
    expect(menu).not.toContain("Champion");
    expect(within(nav()).getAllByRole("group").map((g) => g.querySelectorAll("button").length)).toEqual([2, 3, 2]);
    expect(within(nav()).getByRole("group", { name: "Statistiques" })).toHaveTextContent("Classements");
    await act(async () => bridge.emit(sampleState({ draft: sampleDraft() })));
    expect(main()).toEqual(["Accueil", "Sélection", "Tier list", "Historique", "Collection"]);
    // Profil et Lens mis à part, le compte est celui du registre.
    expect(main().length + menu.length - 2).toBe(TABS.filter((d) => !("hidden" in d && d.hidden)).length);
  });

  it("marque l'écran courant ; un écran du menu prend la place de « Plus »", async () => {
    start();
    expect(shownScreen()).toBe("Accueil");
    await openScreen("Historique");
    expect(shownScreen()).toBe("Historique");
    await openScreen("Classements");
    expect(more()).toHaveTextContent("Classements");
    expect(more()).toHaveAttribute("aria-current", "page");
    expect(press("Historique")).not.toHaveAttribute("aria-current");
  });

  it("se parcourt aux flèches gauche et droite, en boucle, et s'active avec Entrée", async () => {
    start();
    press("Accueil").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(press("Tier list")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(more()).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{Enter}");
    expect(shownScreen()).toBe("Historique");
  });

  it("le menu se parcourt haut et bas, Échap le ferme et rend le focus", async () => {
    start();
    const first = await navItem(/^Mon profil : /);
    first.focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(press("Récap")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(press("Mon Lens")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(more()).toHaveFocus();
  });

  it("la Sélection n'est plus un onglet d'ouverture ; un ancien réglage retombe sur l'Accueil", () => {
    expect(START_TABS.map((s) => s.id)).not.toContain("selection");
    expect(startTab("selection")).toBeUndefined();
  });

  it("l'onglet Sélection suit le client, sans pastille", async () => {
    const bridge = idle();
    start(bridge);
    expect(within(nav()).queryByRole("button", { name: "Sélection" })).toBeNull();
    await act(async () => bridge.emit(sampleState({ draft: sampleDraft() })));
    expect(press("Sélection").querySelector("svg")).not.toBeNull();
  });
});

describe("mon profil", () => {
  it("l'entrée porte mon Riot ID ; elle ouvre mon profil et devient l'écran courant", async () => {
    start();
    const link = await navItem(/^Mon profil : /);
    expect(link).toHaveAccessibleName("Mon profil : Lavande#EUW");
    expect(link).not.toHaveAttribute("aria-current");
    await userEvent.click(link);
    expect(await screen.findByRole("heading", { level: 1, name: "Profil" })).toBeInTheDocument();
    expect(await navItem(/^Mon profil : /)).toHaveAttribute("aria-current", "page");
  });

  it("le profil d'un autre joueur n'est pas marqué comme le mien", async () => {
    const onProfile = () => {};
    const { rerender } = render(<Nav tab="profile" onTab={onProfile} onProfile={onProfile} onLens={onProfile} />);
    expect(more()).toHaveTextContent("Joueur");
    rerender(<Nav tab="profile" onMyProfile onTab={onProfile} onProfile={onProfile} onLens={onProfile} />);
    expect(more()).toHaveTextContent("Mon profil");
    expect(more()).toHaveAttribute("aria-current", "page");
  });

  it("plus d'onglet « Joueur », ni au menu ni à l'ouverture", async () => {
    start();
    await navItem(/^Mon profil : /);
    expect(within(nav()).queryByRole("button", { name: "Joueur" })).toBeNull();
    expect(START_TABS.map((s) => s.id)).not.toContain("profile");
    expect(startTab("profile")).toBeUndefined();
  });

  it("sur mon propre profil, pas de retour « Mon profil »", async () => {
    start();
    await openMyProfile();
    await screen.findByRole("region", { name: "Amis" });
    expect(screen.queryByRole("button", { name: "← Mon profil" })).toBeNull();
  });

  it("la carte « Amis » est sur mon profil, avec un texte à jour", async () => {
    start();
    await openMyProfile();
    const card = await screen.findByRole("region", { name: "Amis" });
    expect(await within(card).findByText(/avec la recherche du haut, puis suis-le depuis son profil/)).toBeInTheDocument();
  });
});

describe("partout", () => {
  withTierTable();

  it("plus de pastille de connexion dans l'en-tête", async () => {
    start();
    await navItem(/^Mon profil : /);
    expect(screen.queryByRole("img", { name: /^Client / })).toBeNull();
  });

  it("aucun bouton « Actualiser » : ni accueil, ni profil, ni En cours", async () => {
    start();
    await openMyProfile();
    await screen.findByRole("region", { name: "Amis" });
    expect(screen.queryByRole("button", { name: "Actualiser" })).toBeNull();
    for (const tab of ["Accueil", "En cours"]) {
      await openScreen(tab);
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("button", { name: "Actualiser" })).toBeNull();
    }
  });

  it("« Recharger l'écran » redemande même une réponse encore récente", async () => {
    const base = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), sampleSettings({ serverUrl: "https://a.example" }));
    start(cachedBridge(base) as FakeBridge);
    await openScreen("Tier list");
    await screen.findByRole("table");
    const asked = base.getTierlist.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    await screen.findByRole("table");
    await new Promise((done) => setTimeout(done, 20));
    expect(base.getTierlist.mock.calls.length).toBe(asked + 1);
  });
});
