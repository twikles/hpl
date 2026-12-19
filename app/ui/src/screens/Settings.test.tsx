import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleSettings, sampleState } from "../fixtures";
import { fakeBridge } from "../testing";
import Settings from "./Settings";

function renderSettings() {
  const bridge = fakeBridge(null, sampleSettings());
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("Réglages", () => {
  it("choosing Flash D and saving sends flashKey D", async () => {
    const bridge = renderSettings();
    const d = await screen.findByRole("button", { name: "D" });
    expect(d).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(d);
    expect(d).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ flashKey: "D" }));
    expect(await screen.findByText("Réglages enregistrés.")).toBeInTheDocument();
  });

  it("edits every field", async () => {
    const bridge = renderSettings();
    const url = await screen.findByLabelText("Adresse du serveur");
    expect(url).toHaveValue("http://localhost:8787");
    await userEvent.clear(url);
    await userEvent.type(url, "http://nas:8787");
    const key = screen.getByLabelText("Clé d'accès");
    expect(key).toHaveAttribute("type", "password");
    await userEvent.type(key, "s3cret");
    await userEvent.click(screen.getByLabelText("Import automatique"));
    await userEvent.click(screen.getByLabelText("Lancer au démarrage de Windows"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith({
      serverUrl: "http://nas:8787",
      accessKey: "s3cret",
      autoImport: false,
      flashKey: "F",
      launchAtStartup: false,
      statsBracket: null,
      myRiotId: "",
      importRunes: true,
      importSpells: true,
      importItems: true,
      notifications: true,
      accounts: [],
      activeAccount: null,
    });
  });

  it("lets runes, spells and items be unchecked separately", async () => {
    const bridge = renderSettings();
    const group = await screen.findByRole("group", { name: "Éléments importés" });
    expect(within(group).getByLabelText("Runes")).toBeChecked();
    await userEvent.click(within(group).getByLabelText("Objets"));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(
      expect.objectContaining({ importRunes: true, importSpells: true, importItems: false }),
    );
  });

  it("notifications are on by default and can be switched off", async () => {
    const bridge = renderSettings();
    const box = await screen.findByLabelText("Notifications (partie trouvée, import fait)");
    expect(box).toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(expect.objectContaining({ notifications: false }));
  });

  it("« Rang des stats » defaults to Auto and saves the chosen bracket", async () => {
    const bridge = renderSettings();
    const select = await screen.findByLabelText("Rang des stats");
    expect(select).toHaveValue("AUTO");
    const options = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Auto", "Tous", "Argent+", "Or+", "Platine+", "Émeraude+", "Diamant+", "Maître+"]);
    await userEvent.selectOptions(select, "Or+");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ statsBracket: "GOLD" }));
    await userEvent.selectOptions(select, "Auto");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ statsBracket: null }));
  });

  it("shows a saved bracket", async () => {
    const bridge = fakeBridge(null, sampleSettings({ statsBracket: "MASTER" }));
    render(
      <BridgeContext.Provider value={bridge}>
        <Settings />
      </BridgeContext.Provider>,
    );
    expect(await screen.findByLabelText("Rang des stats")).toHaveValue("MASTER");
  });

  it("accepts an address without http:// (plain text field)", async () => {
    const bridge = renderSettings();
    const url = await screen.findByLabelText("Adresse du serveur");
    expect(url).toHaveAttribute("type", "text");
    expect(url).toHaveAttribute("placeholder", "http://192.168.1.20:8787");
    await userEvent.clear(url);
    await userEvent.type(url, "192.168.1.20:8787");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ serverUrl: "192.168.1.20:8787" }));
  });

  it("shows the app version and reports an up-to-date app", async () => {
    const bridge = renderSettings();
    expect(await screen.findByText("Version 0.1.0")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Rechercher une mise à jour" }));
    expect(bridge.checkUpdate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("HPL est à jour")).toBeInTheDocument();
  });

  it("reports a found update and a failed check", async () => {
    const bridge = renderSettings();
    bridge.checkUpdate.mockResolvedValueOnce({ version: "0.3.0", notes: null });
    const btn = await screen.findByRole("button", { name: "Rechercher une mise à jour" });
    await userEvent.click(btn);
    expect(await screen.findByText("Mise à jour 0.3.0 disponible")).toBeInTheDocument();
    bridge.checkUpdate.mockRejectedValueOnce("Impossible de joindre le serveur de mises à jour.");
    await userEvent.click(btn);
    expect(await screen.findByText("Impossible de joindre le serveur de mises à jour.")).toBeInTheDocument();
  });

  it("« Mon Riot ID » is saved, and a malformed one blocks saving", async () => {
    const bridge = renderSettings();
    const field = await screen.findByLabelText("Mon Riot ID");
    expect(field).toHaveAttribute("placeholder", "Nom#TAG");
    await userEvent.type(field, "Lavande");
    expect(screen.getByText("Format attendu : Nom#TAG")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await userEvent.type(field, "#EUW");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ myRiotId: "Lavande#EUW" }));
  });
});

describe("Réglages : stats en cours (P0-12)", () => {
  it("shows the patch and the bracket moved out of the header", async () => {
    const st = sampleState();
    render(
      <BridgeContext.Provider value={fakeBridge(null, sampleSettings())}>
        <Settings state={st} />
      </BridgeContext.Provider>,
    );
    expect(await screen.findByText("Stats en cours")).toBeInTheDocument();
    const patch = st.patch ?? st.stats?.patch ?? "";
    expect(screen.getByText(new RegExp(`^patch ${patch.replace(".", "\\.")} · EUW · `))).toBeInTheDocument();
  });

  it("shows dashes without a state", async () => {
    renderSettings();
    expect(await screen.findByText("patch — · EUW · —")).toBeInTheDocument();
  });

  describe("lien d'invitation", () => {
    const LINK = "hpl://join?server=http%3A%2F%2Fnas%3A8787&key=Secrete";

    it("le champ est masqué et un import réussi met à jour adresse et clé", async () => {
      const bridge = renderSettings();
      bridge.importInvite.mockResolvedValueOnce({ status: "imported", serverUrl: "http://nas:8787" });
      bridge.getSettings.mockResolvedValue(sampleSettings({ serverUrl: "http://nas:8787", accessKey: "Secrete" }));
      const field = await screen.findByLabelText("Coller un lien d'invitation");
      expect(field).toHaveAttribute("type", "password");
      await userEvent.type(field, LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(bridge.importInvite).toHaveBeenCalledWith(LINK, false);
      expect(await screen.findByText("Invitation importée : http://nas:8787")).toBeInTheDocument();
      expect(screen.getByLabelText("Adresse du serveur")).toHaveValue("http://nas:8787");
      expect(screen.getByLabelText("Clé d'accès")).toHaveValue("Secrete");
      expect(field).toHaveValue("");
    });

    it("demande confirmation avant d'écraser, et Annuler ne change rien", async () => {
      const bridge = renderSettings();
      bridge.importInvite.mockResolvedValueOnce({ status: "needs_confirmation", serverUrl: "http://nas:8787" });
      await userEvent.type(await screen.findByLabelText("Coller un lien d'invitation"), LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      expect(await screen.findByText(/Remplacer l'adresse et la clé actuelles/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
      expect(bridge.importInvite).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/Remplacer l'adresse/)).not.toBeInTheDocument();
      expect(screen.getByLabelText("Adresse du serveur")).toHaveValue("http://localhost:8787");
    });

    it("Remplacer renvoie le lien avec confirmed = true", async () => {
      const bridge = renderSettings();
      bridge.importInvite.mockResolvedValueOnce({ status: "needs_confirmation", serverUrl: "http://nas:8787" });
      await userEvent.type(await screen.findByLabelText("Coller un lien d'invitation"), LINK);
      await userEvent.click(screen.getByRole("button", { name: "Importer le lien" }));
      await userEvent.click(await screen.findByRole("button", { name: "Remplacer" }));
      expect(bridge.importInvite).toHaveBeenLastCalledWith(LINK, true);
    });

    it("un lien refusé affiche un message sans écho du lien ni de la clé", async () => {
      const bridge = renderSettings();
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
