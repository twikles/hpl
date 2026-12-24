import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleSettings, sampleState } from "../fixtures";
import { fakeBridge, type FakeBridge, choose, optionsOf, settingsPage } from "../testing";
import Settings from "./Settings";
import type { AppState } from "../generated/AppState";

function renderSettings(settings = sampleSettings(), state?: AppState) {
  const bridge = fakeBridge(null, settings);
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings state={state} />
    </BridgeContext.Provider>,
  );
  return bridge;
}
const renderApp = (bridge: FakeBridge, tab?: "settings") =>
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
    </BridgeContext.Provider>,
  );
const nav = () => screen.findByRole("navigation", { name: "Rubriques des réglages" });
const draft = (advanced = false) => settingsPage("Sélection des champions", { advanced });
const sw = (name: string) => screen.findByRole("switch", { name });

afterEach(() => vi.unstubAllGlobals());

describe("Réglages : disposition", () => {
  it("navigation à gauche avec ses sous-parties, titre et cartes à droite", async () => {
    renderSettings();
    const menu = await nav();
    for (const name of ["Général", "Serveur", "Comptes", "Aide et diagnostic", "Sélection des champions"])
      expect(within(menu).getAllByRole("button", { name }).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { level: 2, name: "Général" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Application" })).toBeInTheDocument();
    // Une seule carte : ni sommaire ni intertitre en double.
    expect(within(menu).queryByRole("button", { name: "Application" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Import automatique" })).not.toBeInTheDocument();
    await draft();
    expect(screen.getByRole("heading", { level: 2, name: "Sélection des champions" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Import automatique" })).toBeInTheDocument();
    for (const name of ["Import", "Statistiques"]) expect(within(menu).getByRole("button", { name })).toBeInTheDocument();
  });

  it("la recherche trouve un réglage sur toutes les pages", async () => {
    renderSettings();
    await userEvent.type(await screen.findByRole("searchbox", { name: "Chercher un réglage" }), "flash");
    expect(screen.getByRole("button", { name: "D" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Application" })).not.toBeInTheDocument();
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), "zzzz");
    expect(screen.getByText("Aucun réglage ne correspond.")).toBeInTheDocument();
  });
});

describe("Réglages : application", () => {
  it("un interrupteur est appliqué tout de suite", async () => {
    const bridge = renderSettings();
    const startup = await sw("Lancer au démarrage de Windows");
    await userEvent.click(startup);
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ launchAtStartup: false }));
    await userEvent.click(await sw("Réduire dans la zone de notification"));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ launchAtStartup: false, closeToTray: false }));
    await userEvent.click(await sw("Notifications (partie trouvée, import fait)"));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ launchAtStartup: false, closeToTray: false, notifications: false }));
    expect(await screen.findByText("Réglages enregistrés.")).toBeInTheDocument();
  });

  it("un enregistrement refusé remet l'interrupteur et le dit", async () => {
    const bridge = renderSettings();
    bridge.setSettings.mockRejectedValueOnce("disque plein");
    const startup = await sw("Lancer au démarrage de Windows");
    await userEvent.click(startup);
    await waitFor(() => expect(startup).toBeChecked());
    expect(screen.getByText("Impossible d'enregistrer les réglages.")).toBeInTheDocument();
  });

  it("onglet à l'ouverture : la liste enregistre le choix", async () => {
    const bridge = renderSettings();
    await settingsPage("Général", { advanced: true });
    choose(screen.getByLabelText("Onglet à l'ouverture"), "tierlist");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ startTab: "tierlist" }));
  });

  it("l'application s'ouvre sur l'onglet choisi", async () => {
    renderApp(fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), sampleSettings({ startTab: "tierlist" })));
    expect(await screen.findByRole("main", { name: "Tier list" })).toBeInTheDocument();
  });

  it("version et mise à jour", async () => {
    const bridge = renderSettings();
    expect(await screen.findByText("Version 0.1.0")).toBeInTheDocument();
    const btn = screen.getByRole("button", { name: "Rechercher une mise à jour" });
    await userEvent.click(btn);
    expect(await screen.findByText("HPL est à jour")).toBeInTheDocument();
    bridge.checkUpdate.mockResolvedValueOnce({ version: "0.3.0", notes: null });
    await userEvent.click(btn);
    expect(await screen.findByText("Mise à jour 0.3.0 disponible")).toBeInTheDocument();
    bridge.checkUpdate.mockRejectedValueOnce("Impossible de joindre le serveur de mises à jour.");
    await userEvent.click(btn);
    expect(await screen.findByText("Impossible de joindre le serveur de mises à jour.")).toBeInTheDocument();
  });

  it("export des journaux : le chemin du fichier, ou l'échec", async () => {
    const bridge = renderSettings();
    await settingsPage("Aide et diagnostic", { advanced: true });
    const btn = screen.getByRole("button", { name: "Exporter les journaux" });
    await userEvent.click(btn);
    expect(await screen.findByText(/hpl-journaux-1\.log/)).toBeInTheDocument();
    bridge.exportLogs.mockRejectedValueOnce("rien");
    await userEvent.click(btn);
    expect(await screen.findByText("Export impossible.")).toBeInTheDocument();
  });
});

describe("Réglages : serveur et comptes", () => {
  it("les champs de texte attendent leur bouton", async () => {
    const bridge = renderSettings();
    await settingsPage("Serveur", { advanced: true });
    const url = screen.getByLabelText("Adresse du serveur");
    expect(url).toHaveValue("http://localhost:8787");
    expect(url).toHaveAttribute("type", "text");
    await userEvent.clear(url);
    await userEvent.type(url, "192.168.1.20:8787");
    const key = screen.getByLabelText("Clé d'accès");
    expect(key).toHaveAttribute("type", "password");
    await userEvent.type(key, "s3cret");
    expect(bridge.setSettings).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer le serveur" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ serverUrl: "192.168.1.20:8787", accessKey: "s3cret" }));
  });

  it("« Mon Riot ID » mal formé bloque son bouton", async () => {
    const bridge = renderSettings();
    await settingsPage("Comptes");
    const field = screen.getByLabelText("Mon Riot ID");
    await userEvent.type(field, "Lavande");
    expect(screen.getByText("Format attendu : Nom#TAG")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer le Riot ID" })).toBeDisabled();
    await userEvent.type(field, "#EUW");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer le Riot ID" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ myRiotId: "Lavande#EUW" }));
  });

  it("comptes connus : retirer demande confirmation", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }), sampleSettings());
    renderApp(bridge, "settings");
    await settingsPage("Comptes");
    const card = screen.getByRole("region", { name: "Comptes" });
    await userEvent.click((await within(card).findAllByRole("button", { name: /^Dissocier / }))[0]!);
    expect(bridge.removeAccount).not.toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Confirmer" }));
    expect(bridge.removeAccount).toHaveBeenCalledTimes(1);
  });

  it("réinitialisation : rien sans confirmation, puis tout est effacé et l'application rechargée", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    localStorage.setItem("hpl.temoin", "1");
    const bridge = renderSettings();
    await settingsPage("Aide et diagnostic");
    const reset = screen.getByRole("button", { name: "Réinitialiser" });
    await userEvent.click(reset);
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(bridge.resetLocalData).not.toHaveBeenCalled();
    await userEvent.click(reset);
    await userEvent.click(screen.getByRole("button", { name: "Tout effacer" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(bridge.resetLocalData).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("hpl.temoin")).toBeNull();
  });
});

describe("Réglages : jeu", () => {
  it("import, éléments importés et touche de Flash", async () => {
    const bridge = renderSettings();
    await draft();
    const group = screen.getByRole("group", { name: "Éléments importés" });
    await userEvent.click(within(group).getByRole("switch", { name: "Objets" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ importItems: false }));
    const d = screen.getByRole("button", { name: "D" });
    await userEvent.click(d);
    expect(d).toHaveAttribute("aria-pressed", "true");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ importItems: false, flashKey: "D" }));
    await userEvent.click(await sw("Import automatique"));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ autoImport: false, importItems: false, flashKey: "D" }));
    expect(screen.queryByRole("group", { name: "Éléments importés" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "D" })).not.toBeInTheDocument();
  });

  it("région : EUW par défaut, Corée au choix", async () => {
    const bridge = renderSettings();
    await draft();
    const select = screen.getByLabelText("Région");
    expect(select).toHaveAttribute("data-value", "euw");
    expect(optionsOf(select).map((o) => o.textContent)).toEqual(["Europe de l'Ouest (EUW)", "Corée (KR)"]);
    choose(select, "Corée (KR)");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ region: "kr" }));
  });

  it("« Rang des stats » : Auto par défaut", async () => {
    const bridge = renderSettings();
    await draft();
    const select = screen.getByLabelText("Rang des stats");
    expect(select).toHaveAttribute("data-value", "AUTO");
    const options = optionsOf(select).map((o) => o.textContent);
    expect(options).toEqual(["Auto", "Tous", "Argent+", "Or+", "Platine+", "Émeraude+", "Diamant+", "Maître+"]);
    choose(select, "Or+");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ statsBracket: "GOLD" }));
    choose(select, "Auto");
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ statsBracket: null }));
  });

  it("stats en cours : patch et tranche, ou des tirets", async () => {
    const st = sampleState();
    renderSettings(sampleSettings(), st);
    await draft(true);
    expect(screen.getByText("Stats en cours")).toBeInTheDocument();
    const patch = st.patch ?? st.stats?.patch ?? "";
    expect(screen.getByText(new RegExp(`^patch ${patch.replace(".", "\\.")} · EUW · `))).toBeInTheDocument();
  });
});

describe("Réglages : invitation", () => {
  describe("lien d'invitation", () => {
    const LINK = "hpl://join?server=http%3A%2F%2Fnas%3A8787&key=Secrete";

    it("le champ est masqué et un import réussi met à jour adresse et clé", async () => {
      const bridge = renderSettings();
      await settingsPage("Serveur");
      bridge.importInvite.mockResolvedValueOnce({ status: "imported", serverUrl: "http://nas:8787" });
      bridge.getSettings.mockResolvedValue(sampleSettings({ serverUrl: "http://nas:8787", accessKey: "Secrete" }));
      const field = await screen.findByLabelText("Coller un lien d'invitation");
      expect(field).toHaveAttribute("type", "password");
      await userEvent.type(field, LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(bridge.importInvite).toHaveBeenCalledWith(LINK, false);
      expect(await screen.findByText("Invitation importée : http://nas:8787")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Avancé" }));
      expect(screen.getByLabelText("Adresse du serveur")).toHaveValue("http://nas:8787");
      expect(screen.getByLabelText("Clé d'accès")).toHaveValue("Secrete");
      expect(field).toHaveValue("");
    });

    it("demande confirmation avant d'écraser, et Annuler ne change rien", async () => {
      const bridge = renderSettings();
      await settingsPage("Serveur");
      bridge.importInvite.mockResolvedValueOnce({ status: "needs_confirmation", serverUrl: "http://nas:8787" });
      await userEvent.type(await screen.findByLabelText("Coller un lien d'invitation"), LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(await screen.findByText(/Remplacer l'adresse et la clé actuelles/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
      expect(bridge.importInvite).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/Remplacer l'adresse/)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Avancé" }));
      expect(screen.getByLabelText("Adresse du serveur")).toHaveValue("http://localhost:8787");
    });

    it("Remplacer renvoie le lien avec confirmed = true", async () => {
      const bridge = renderSettings();
      await settingsPage("Serveur");
      bridge.importInvite.mockResolvedValueOnce({ status: "needs_confirmation", serverUrl: "http://nas:8787" });
      await userEvent.type(await screen.findByLabelText("Coller un lien d'invitation"), LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      await userEvent.click(await screen.findByRole("button", { name: "Remplacer" }));
      expect(bridge.importInvite).toHaveBeenLastCalledWith(LINK, true);
    });

    it("un lien refusé affiche un message sans écho du lien ni de la clé", async () => {
      const bridge = renderSettings();
      await settingsPage("Serveur");
      bridge.importInvite.mockRejectedValueOnce("malformed");
      await userEvent.type(await screen.findByLabelText("Coller un lien d'invitation"), LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(await screen.findByText("Lien d'invitation invalide.")).toBeInTheDocument();
      bridge.importInvite.mockRejectedValueOnce("unknown_scheme");
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(await screen.findByText("Ce n'est pas un lien d'invitation HPL.")).toBeInTheDocument();
      bridge.importInvite.mockRejectedValueOnce("save_failed");
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(await screen.findByText(/Réglages non enregistrés/)).toBeInTheDocument();
      expect(screen.queryByText("Lien d'invitation invalide.")).not.toBeInTheDocument();
      expect(document.body.textContent).not.toContain("Secrete");
    });
  });
});

describe("Réglages : index", () => {
  it("montre un pictogramme décoratif devant chaque page", async () => {
    renderSettings();
    const nav = await screen.findByRole("navigation", { name: "Rubriques des réglages" });
    const pages = [...nav.querySelectorAll(".st-page")];
    expect(pages).toHaveLength(7);
    for (const page of pages) expect(page.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });
});

describe("Réglages : sélection des champions", () => {
  it.each([
    ["Passer devant en sélection des champions", "focusOnSelect"],
    ["Revenir à League après un pick ou un ban", "focusBackToLeague"],
    ["Masquer les champions survolés", "hideHovers"],
    ["Toujours prendre le matchup", "alwaysMatchup"],
  ] as const)("« %s » est désactivé par défaut et s'enregistre", async (label, key) => {
    const bridge = renderSettings();
    await draft(true);
    const toggle = await sw(label);
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(bridge.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ [key]: true }));
  });
});
