import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleLabels, sampleSettings, sampleState } from "../fixtures";
import type { AppState } from "../generated/AppState";
import { fakeBridge } from "../testing";

function renderApp(state: AppState | null, settings = sampleSettings(), initialTab: "selection" | "settings" = "selection") {
  const bridge = fakeBridge(state, settings);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

/** Patch et tranche : affichés dans les Réglages depuis P0-12. */
/** « Stats en cours » est sur la page Jeu des réglages. */
const current = async (text: string) => {
  await userEvent.click(await screen.findByRole("button", { name: "Jeu" }));
  return screen.findByText((c) => c.endsWith(text) && c.startsWith("patch "));
};

const importButton = () => screen.getByRole("button", { name: "Importer runes, sorts et objets" });

describe("Sélection", () => {
  it("renders the champion, its stats and an enabled import button", async () => {
    const bridge = renderApp(sampleState());
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
    expect(screen.getByText("52,4 %")).toBeInTheDocument();
    expect(screen.getByText("18 402")).toBeInTheDocument();
    expect(screen.getByText("rôle assigné : Mid")).toBeInTheDocument();
    expect(screen.getByText("Électrocution")).toBeInTheDocument();
    expect(screen.getByText("Compagnon de Luden")).toBeInTheDocument();
    expect(screen.getByText("11 min")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Client League connecté" })).toBeInTheDocument();
    expect(importButton()).toBeEnabled();
    await userEvent.click(importButton());
    expect(bridge.importNow).toHaveBeenCalledTimes(1);
  });

  it("settings show the patch and the rank bracket actually used", async () => {
    const stats = { ...sampleState().stats!, bracket: "GOLD" as const };
    renderApp(sampleState({ phase: "idle", stats, bracket: "PLATINUM" }), sampleSettings(), "settings");
    // Stats shown: their bracket (the server's answer).
    expect(await current("patch 26.24 · EUW · or+")).toBeInTheDocument();
    cleanup();
    // No stats yet: the bracket that will be requested.
    renderApp(sampleState({ phase: "idle", stats: null, loading: true, bracket: "ALL" }), sampleSettings(), "settings");
    expect(await current("· EUW · tous")).toBeInTheDocument();
  });

  it("settings show the Auto range (own tier and the one above)", async () => {
    const stats = { ...sampleState().stats!, bracket: "SILVER" as const, bracketMax: "GOLD" as const };
    renderApp(sampleState({ phase: "idle", stats, bracket: "SILVER", bracketMax: "GOLD" }), sampleSettings(), "settings");
    expect(await current("· EUW · argent–or")).toBeInTheDocument();
    cleanup();
    // A server without bounds answers « silver and above » (no bracketMax,
    // read as null by the app core): shown as such.
    const old = { ...stats, bracketMax: null };
    renderApp(sampleState({ phase: "idle", stats: old, bracket: "SILVER", bracketMax: "GOLD" }), sampleSettings(), "settings");
    expect(await current("· EUW · argent+")).toBeInTheDocument();
  });

  it("shows no-data message and disables import", () => {
    renderApp(sampleState({ stats: null, statsError: "no_data" }));
    expect(
      screen.getByText("Pas encore assez de parties pour ce champion sur ce rôle."),
    ).toBeInTheDocument();
    expect(importButton()).toBeDisabled();
    expect(screen.getByRole("heading", { name: "Ahri" })).toBeInTheDocument();
  });

  it.each([
    ["unreachable", "Serveur de stats injoignable. Vérifie l'adresse dans Réglages."],
    ["unauthorized", "Clé d'accès refusée par le serveur."],
    ["server", "Le serveur de stats a rencontré une erreur."],
  ] as const)("shows the %s error", (kind, text) => {
    renderApp(sampleState({ stats: null, statsError: kind }));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(importButton()).toBeDisabled();
  });

  it("a stats error offers Réessayer, which asks the core to refetch", async () => {
    const bridge = renderApp(sampleState({ stats: null, statsError: "unreachable" }));
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(bridge.importNow).toHaveBeenCalledTimes(1);
  });

  it("no Réessayer button without an error", () => {
    renderApp(sampleState());
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
    renderApp(sampleState({ stats: null, loading: true }));
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
  });

  it("clicking JGL asks for the jungle role", async () => {
    const bridge = renderApp(sampleState());
    const roles = screen.getByRole("group", { name: "Rôle" });
    expect(within(roles).getByRole("button", { name: "MID" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(roles).getByRole("button", { name: "JGL" }));
    expect(bridge.setRole).toHaveBeenCalledWith("jungle");
  });

  it("shows the disconnected and waiting messages", () => {
    const bridge = renderApp(sampleState({ lcu: "disconnected", selection: null, stats: null }));
    expect(screen.getByText("Lance League of Legends : HPL se connecte tout seul.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Client fermé" })).toBeInTheDocument();
    act(() => bridge.emit(sampleState({ lcu: "connected", selection: null, stats: null })));
    expect(screen.getByText("En attente d'une sélection de champion…")).toBeInTheDocument();
  });

  it("falls back to ids for unnamed runes and items", () => {
    const labels = sampleLabels();
    delete labels.runeNames[8112];
    delete labels.itemNames[6655];
    renderApp(sampleState({ labels }));
    expect(screen.getByText("#8112")).toBeInTheDocument();
    expect(screen.getByText("#6655")).toBeInTheDocument();
  });

  it("shows shard names from the core's labels, #id otherwise", () => {
    const labels = sampleLabels();
    delete labels.runeNames[5001];
    renderApp(sampleState({ labels }));
    expect(screen.getByText("Vitesse d'attaque")).toBeInTheDocument();
    expect(screen.getByText("Force adaptative")).toBeInTheDocument();
    expect(screen.getByText("#5001")).toBeInTheDocument();
  });

  it("flags previous-patch and low-data stats", () => {
    const s = sampleState();
    s.stats = { ...s.stats!, fromPreviousPatch: true, lowData: true };
    renderApp(s);
    expect(screen.getByText("Stats du patch précédent")).toBeInTheDocument();
    expect(screen.getByText("Peu de données")).toBeInTheDocument();
  });

  it("the auto-import checkbox writes the setting", async () => {
    const bridge = renderApp(sampleState());
    const box = await screen.findByRole("checkbox", { name: "Import auto au verrouillage" });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(bridge.setSettings).toHaveBeenCalledWith(sampleSettings({ autoImport: false }));
  });

  it("shows the last import result", () => {
    renderApp(
      sampleState({
        lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items: "error" } },
      }),
    );
    expect(screen.getByText("runes ✓ · sorts ✓ · objets ✗")).toBeInTheDocument();
  });
});
