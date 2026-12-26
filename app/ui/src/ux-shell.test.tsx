// Finitions de la coque, des réglages et de la sélection : actions sensibles,
// fenêtres et panneaux, info-bulles.
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import App from "./App";
import { BridgeContext } from "./bridge";
import UpdateBanner from "./components/UpdateBanner";
import { sampleSettings, sampleState } from "./fixtures";
import type { AccountsState } from "./generated/AccountsState";
import Settings from "./screens/Settings";
import { fakeBridge, sampleAccount, settingsPage, type FakeBridge } from "./testing";

const two: AccountsState = {
  accounts: [sampleAccount("Lavande"), sampleAccount("Pivoine")],
  active: { gameName: "Lavande", tagLine: "EUW" },
};
const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null });
const wrap = (bridge: FakeBridge, ui: ReactElement) => render(<BridgeContext.Provider value={bridge}>{ui}</BridgeContext.Provider>);
const app = (bridge = fakeBridge(idle(), undefined, { accounts: two })) => {
  wrap(bridge, <App />);
  return bridge;
};
const card = () => screen.findByRole("button", { name: /Lavande/, expanded: false });
const never = () => new Promise<never>(() => {});

beforeEach(() => localStorage.clear());

describe("carte du compte", () => {
  it("la croix demande confirmation ; « Garder » rend le focus à la croix", async () => {
    const bridge = app();
    await userEvent.click(await card());
    const cross = () => screen.getByRole("button", { name: "Retirer Lavande#EUW" });
    await userEvent.click(cross());
    expect(bridge.removeAccount).not.toHaveBeenCalled();
    expect(screen.getByText("Retirer ce compte ?")).toBeInTheDocument();
    const keep = screen.getByRole("button", { name: "Garder" });
    expect(keep).toHaveFocus();
    await userEvent.click(keep);
    expect(cross()).toHaveFocus();
    expect(bridge.removeAccount).not.toHaveBeenCalled();
  });

  it("Échap annule la confirmation sans fermer la liste, puis la ferme", async () => {
    app();
    const toggle = await card();
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("Retirer ce compte ?")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Comptes liés" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Comptes liés" })).toBeNull());
    expect(toggle).toHaveFocus();
  });

  it("« Retirer » confirme, et un seul retrait part", async () => {
    const bridge = app();
    bridge.removeAccount.mockImplementation(never);
    await userEvent.click(await card());
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer Lavande#EUW" }));
    await userEvent.click(screen.getByRole("button", { name: "Retirer" }));
    expect(bridge.removeAccount).toHaveBeenCalledTimes(1);
  });
});

describe("recherches récentes effacées", () => {
  it("« Annuler » les remet, dans l'ordre", async () => {
    const recent = [
      { gameName: "Copain", tagLine: "EUW" },
      { gameName: "Mira", tagLine: "EUW" },
    ];
    localStorage.setItem("hpl.recentPlayers", JSON.stringify(recent));
    app();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.click(screen.getByRole("button", { name: "Effacer les recherches récentes" }));
    expect(screen.getByText(/Recherches récentes effacées/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(JSON.parse(localStorage.getItem("hpl.recentPlayers")!)).toEqual(recent);
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining("Copain#EUW"), expect.stringContaining("Mira#EUW")]);
  });
});

describe("fenêtres", () => {
  it("Échap dans le rapport ferme le rapport seul, le focus revient au signal du bandeau", async () => {
    const bridge = fakeBridge(idle(), undefined, { accounts: two });
    bridge.checkServer.mockRejectedValue("unreachable");
    app(bridge);
    const dot = await screen.findByRole("button", { name: /Serveur injoignable/ });
    await userEvent.click(dot);
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    expect(screen.getByRole("textbox", { name: "Que s'est-il passé ?" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Signaler un problème" })).toBeNull());
    expect(dot).toHaveFocus();
  });

  it("la recherche se ferme au clic sur le voile et rend le focus", async () => {
    app();
    const open = await screen.findByRole("button", { name: /Recherche un joueur/ });
    await userEvent.click(open);
    await userEvent.click(document.querySelector(".palette-veil")!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Recherche" })).toBeNull());
    expect(open).toHaveFocus();
  });

  it("le premier lancement ne se ferme pas d'un clic à côté", async () => {
    const bridge = app(fakeBridge(idle(), sampleSettings({ onboardingDone: false })));
    const dialog = await screen.findByRole("dialog", { name: /Bienvenue/ });
    expect(dialog).toHaveFocus();
    await userEvent.click(document.querySelector(".fr-veil")!);
    expect(screen.getByRole("dialog", { name: /Bienvenue/ })).toBeInTheDocument();
    expect(bridge.setSettings).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Bienvenue/ })).toBeNull());
  });
});

describe("mise à jour", () => {
  it("deux clics sur Installer, une seule installation, bouton occupé", async () => {
    const bridge = fakeBridge(idle());
    bridge.getUpdateStatus.mockResolvedValue({ version: "9.0.0", notes: null });
    bridge.installUpdate.mockImplementation(never);
    wrap(bridge, <UpdateBanner />);
    await userEvent.click(await screen.findByRole("button", { name: /9\.0\.0/ }));
    const install = await screen.findByRole("button", { name: /Redémarrer|Installer/ });
    act(() => {
      fireEvent.click(install);
      fireEvent.click(install);
    });
    expect(bridge.installUpdate).toHaveBeenCalledTimes(1);
    expect(install).toHaveAttribute("aria-busy", "true");
  });
});

describe("réglages", () => {
  const settings = () => {
    const bridge = fakeBridge(null);
    wrap(bridge, <Settings />);
    return bridge;
  };

  it("réinitialiser : le focus va sur « Annuler », puis revient au bouton", async () => {
    settings();
    await settingsPage("Aide");
    const button = screen.getByRole("button", { name: "Réinitialiser" });
    await userEvent.click(button);
    const cancel = screen.getByRole("button", { name: "Annuler" });
    expect(cancel).toHaveFocus();
    await userEvent.click(cancel);
    expect(button).toHaveFocus();
  });

  it("un Riot ID mal formé est relié à son champ", async () => {
    settings();
    await settingsPage("Comptes");
    const field = screen.getByLabelText("Mon Riot ID");
    await userEvent.type(field, "Lavande");
    expect(field).toHaveAccessibleDescription(/Format attendu : Nom#TAG/);
  });

  it("« Avancé » montre une icône, pas un caractère, et déplie en douceur", async () => {
    settings();
    await settingsPage("Général");
    const advanced = screen.getByRole("button", { name: "Avancé" });
    expect(advanced.querySelector("svg")).not.toBeNull();
    await userEvent.click(advanced);
    expect(document.querySelector(".st-advanced .ui-reveal")).not.toBeNull();
  });
});

describe("info-bulles et icônes", () => {
  const files = import.meta.glob(
    [
      "./components/{Header,TopProgress,UpdateBanner,WindowControls,FullscreenWarning}.tsx",
      "./components/{nav,search,status,first-run,settings,selection,live,notes}/*.tsx",
      "./screens/{Settings,Selection,Live}.tsx",
      "!**/*.test.tsx",
    ],
    { query: "?raw", import: "default", eager: true },
  ) as Record<string, string>;

  it("aucune info-bulle native ni caractère en guise d'icône", () => {
    expect(Object.keys(files).length).toBeGreaterThan(30);
    for (const [name, source] of Object.entries(files)) {
      // `title=` reste permis sur les composants (majuscule) : c'est leur titre visible.
      const native = source.match(/<[a-z][\w-]*\b(?:[^<>]|=>)*?\stitle=/g);
      expect(native, name).toBeNull();
      expect(source, name).not.toMatch(/[×✕▸▾]/);
    }
  });
});
