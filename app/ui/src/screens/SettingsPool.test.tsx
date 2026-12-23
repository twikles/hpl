import { act, render, screen, within } from "@testing-library/react";
import { settingsPage } from "../testing";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleSettings } from "../fixtures";
import { fakeBridge } from "../testing";
import Settings from "./Settings";

const catalog = sampleCatalog();
const nameOf = (id: number) => catalog.championNames[id]!;
const empty = sampleSettings().championPool;

function show(settings = sampleSettings(), bridge = fakeBridge(null, settings)) {
  render(
    <BridgeContext.Provider value={bridge}>
      <Settings catalog={catalog} />
    </BridgeContext.Provider>,
  );
  return bridge;
}
const nav = () => screen.findByRole("navigation", { name: "Rubriques des réglages" });
const goTo = async (name: string) => userEvent.click(within(await nav()).getByRole("button", { name }));
const role = (name: string) => screen.getByRole("group", { name: `Pool ${name}` });
const field = (name: string) => within(role(name)).getByRole("combobox");
const add = async (lane: string, text: string) => userEvent.type(field(lane), `${text}{Enter}`);

describe("Réglages : pool de champions", () => {
  it("ajoute par le nom (sans accents ni casse) et retire", async () => {
    const bridge = show();
    await goTo("Sélection des champions");
    await add("Mid", nameOf(103).toUpperCase());
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ championPool: { ...empty, mid: [103] } }));
    expect(field("Mid")).toHaveValue("");
    await userEvent.click(within(role("Mid")).getByRole("button", { name: `Retirer ${nameOf(103)}` }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ championPool: empty }));
  });

  it("nom inconnu ou déjà présent : rien n'est enregistré, la saisie reste", async () => {
    const bridge = show(sampleSettings({ championPool: { ...empty, mid: [103] } }));
    await goTo("Sélection des champions");
    await add("Mid", "zzz");
    expect(within(role("Mid")).getByRole("alert")).toHaveTextContent("Champion inconnu");
    expect(field("Mid")).toHaveValue("zzz");
    await userEvent.clear(field("Mid"));
    await add("Mid", nameOf(103));
    expect(within(role("Mid")).getByRole("alert")).toHaveTextContent("déjà");
    expect(bridge.setSettings).not.toHaveBeenCalled();
  });

  it("10 champions au plus par rôle", async () => {
    const full = [901, 902, 903, 904, 905, 906, 907, 908, 909, 910];
    const bridge = show(sampleSettings({ championPool: { ...empty, mid: full } }));
    await goTo("Sélection des champions");
    await add("Mid", nameOf(103));
    expect(within(role("Mid")).getByRole("alert")).toHaveTextContent("10");
    expect(field("Mid")).toHaveValue(nameOf(103));
    expect(bridge.setSettings).not.toHaveBeenCalled();
  });

  it("la saisie survit à un changement de page", async () => {
    show();
    await goTo("Sélection des champions");
    await userEvent.type(field("Top"), "Ori");
    await goTo("Général");
    await goTo("Sélection des champions");
    expect(field("Top")).toHaveValue("Ori");
  });

  it("enregistrement échoué : signalé, annulé, puis « Réessayer » le refait", async () => {
    const bridge = fakeBridge(null, sampleSettings());
    bridge.setSettings.mockRejectedValueOnce("disk");
    show(sampleSettings(), bridge);
    await goTo("Sélection des champions");
    await add("Mid", nameOf(103));
    expect(await screen.findByText("Impossible d'enregistrer les réglages.")).toBeInTheDocument();
    expect(screen.getByText("Pool non enregistré.")).toBeInTheDocument();
    expect(within(role("Mid")).queryByRole("button", { name: `Retirer ${nameOf(103)}` })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ championPool: { ...empty, mid: [103] } }));
    expect(await screen.findByText("Réglages enregistrés.")).toBeInTheDocument();
    expect(within(role("Mid")).getByRole("button", { name: `Retirer ${nameOf(103)}` })).toBeInTheDocument();
    expect(screen.queryByText("Pool non enregistré.")).not.toBeInTheDocument();
  });

  it("un échec arrivé après un ajout plus récent ne le défait pas et n'est pas à réessayer", async () => {
    const bridge = fakeBridge(null, sampleSettings());
    let fail = (_: unknown) => {};
    bridge.setSettings.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    show(sampleSettings(), bridge);
    await goTo("Sélection des champions");
    await add("Mid", nameOf(103));
    await add("Top", nameOf(103));
    await add("Mid", nameOf(61));
    await act(async () => fail("disk"));
    expect(within(role("Mid")).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
    expect(screen.getByText("Réglages enregistrés.")).toBeInTheDocument();
  });
});

describe("Réglages : accélération, réessayer", () => {
  it("accélération matérielle : enregistrée, avec la façon de redémarrer", async () => {
    const bridge = show();
    await settingsPage("Général", { advanced: true });
    const toggle = screen.getByRole("switch", { name: "Accélération matérielle" });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/après redémarrage/i)).toHaveTextContent("zone de notification");
    await userEvent.click(toggle);
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ hardwareAcceleration: false }));
  });

  it("un échec reste signalé après un autre réglage réussi, qui n'est pas défait par « Réessayer »", async () => {
    const bridge = fakeBridge(null, sampleSettings());
    bridge.setSettings.mockRejectedValueOnce("disk");
    show(sampleSettings(), bridge);
    await userEvent.click(await screen.findByRole("switch", { name: "Lancer au démarrage de Windows" }));
    await screen.findByText("Impossible d'enregistrer les réglages.");
    await userEvent.click(screen.getByRole("button", { name: "Avancé" }));
    await userEvent.click(screen.getByRole("switch", { name: "Accélération matérielle" }));
    expect(screen.getByText("Impossible d'enregistrer les réglages.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(bridge.setSettings).toHaveBeenLastCalledWith(sampleSettings({ launchAtStartup: false, hardwareAcceleration: false }));
  });

  it("lecture des réglages échouée : « Réessayer » relit", async () => {
    const bridge = fakeBridge(null, sampleSettings());
    bridge.getSettings.mockRejectedValueOnce("disk");
    show(sampleSettings(), bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    await settingsPage("Général", { advanced: true });
    expect(screen.getByRole("switch", { name: "Accélération matérielle" })).toBeInTheDocument();
  });
});
