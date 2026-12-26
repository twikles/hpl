import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../App";
import FirstRun from "./FirstRun";
import { BridgeContext } from "../../bridge";
import { sampleSettings, sampleState } from "../../fixtures";
import type { AppState } from "../../generated/AppState";
import type { Settings } from "../../generated/Settings";
import { fakeBridge, type FakeBridge } from "../../testing";
import tauriConf from "../../../../src-tauri/tauri.conf.json?raw";
import { NOTES, notesSince } from "./news";

const SEEN = "hpl.whatsnew";
const idle = (over: Partial<AppState> = {}) =>
  sampleState({ lcu: "connected", phase: "idle", queueId: null, selection: null, stats: null, ...over });
const latest = NOTES[0]!.version;

function setup(over: Partial<Settings> = {}, state: AppState = idle(), version = latest, accounts?: Parameters<typeof fakeBridge>[2]): FakeBridge {
  let settings = sampleSettings(over);
  const bridge = fakeBridge(state, settings, accounts);
  // Comme la coque : ce qui est écrit est relu.
  bridge.getSettings.mockImplementation(() => Promise.resolve(settings));
  bridge.setSettings.mockImplementation((next) => {
    settings = next;
    return Promise.resolve();
  });
  bridge.getVersion.mockImplementation(() => Promise.resolve(version));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const guide = () => screen.findByRole("dialog", { name: "Bienvenue dans HPL" });
const news = () => screen.findByRole("dialog", { name: "Nouveautés" });
const written = (bridge: FakeBridge) => bridge.setSettings.mock.calls.at(-1)?.[0];
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));
const click = (name: string | RegExp) => userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));

beforeEach(() => localStorage.clear());

describe("premier lancement guidé", () => {
  it("n'est jamais montré à un utilisateur déjà configuré", async () => {
    setup({ onboardingDone: true });
    await settle();
    expect(screen.queryByRole("dialog", { name: "Bienvenue dans HPL" })).not.toBeInTheDocument();
  });

  it("monté, il relit les réglages au lieu de ceux du lancement", async () => {
    const bridge = fakeBridge(idle(), sampleSettings({ onboardingDone: false }));
    bridge.getSettings.mockResolvedValueOnce(sampleSettings({ onboardingDone: false }));
    bridge.getSettings.mockResolvedValue(sampleSettings({ onboardingDone: false, region: "kr" }));
    render(
      <BridgeContext.Provider value={bridge}>
        <FirstRun state={idle()} catalog={null} />
      </BridgeContext.Provider>,
    );
    await guide();
    await click("Passer");
    await waitFor(() => expect(written(bridge)?.region).toBe("kr"));
  });

  it("se passe d'un clic, et ne revient pas", async () => {
    const bridge = setup({ onboardingDone: false });
    await guide();
    await click("Passer");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(written(bridge)?.onboardingDone).toBe(true);
    // Une installation neuve n'a rien de « nouveau » à lire.
    expect(localStorage.getItem(SEEN)).toBe(latest);
  });

  it("tient en trois écrans : langue et région, compte, réglages utiles", async () => {
    const bridge = setup({ onboardingDone: false, launchAtStartup: true }, idle(), latest, { accounts: { accounts: [], active: null } });
    bridge.getMyRiotId.mockImplementation(() => Promise.resolve(null));
    const box = await guide();
    expect(within(box).getByText("Étape 1 sur 3")).toBeInTheDocument();
    expect(within(box).getByRole("combobox", { name: "Langue" })).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("combobox", { name: "Région" }));
    await userEvent.click(within(box).getByRole("option", { name: /Corée/ }));
    await waitFor(() => expect(written(bridge)?.region).toBe("kr"));
    await click("Suivant");

    expect(within(box).getByText("Étape 2 sur 3")).toBeInTheDocument();
    await userEvent.type(within(box).getByRole("textbox", { name: "Mon Riot ID" }), "Moi#EUW");
    await click("Ajouter");
    expect(bridge.addAccount).toHaveBeenCalledWith("Moi", "EUW");
    expect(await within(box).findByText("Moi#EUW")).toBeInTheDocument();
    await click("Suivant");

    expect(within(box).getByText("Étape 3 sur 3")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("switch", { name: "Lancer au démarrage de Windows" }));
    await waitFor(() => expect(written(bridge)?.launchAtStartup).toBe(false));
    await click("Terminer");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(written(bridge)).toMatchObject({ onboardingDone: true, region: "kr", launchAtStartup: false });
  });

  it("accepte un lien d'invitation", async () => {
    const bridge = setup({ onboardingDone: false });
    await guide();
    await click("Suivant");
    await userEvent.type(screen.getByLabelText("Lien d'invitation"), "hpl://join?server=a&key=b");
    await click("Rejoindre");
    expect(bridge.importInvite).toHaveBeenCalledWith("hpl://join?server=a&key=b", true);
    expect(await screen.findByText(/nas:8787/)).toBeInTheDocument();
  });

  it("attend la fin de la sélection et de la partie", async () => {
    const bridge = setup({ onboardingDone: false }, idle({ phase: "inProgress" }));
    await settle();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => bridge.emit(idle()));
    expect(await guide()).toBeInTheDocument();
  });
});

describe("quoi de neuf", () => {
  it("s'affiche une fois après une mise à jour, puis plus", async () => {
    localStorage.setItem(SEEN, "0.1.0");
    setup();
    const box = await news();
    expect(within(box).getByText(latest)).toBeInTheDocument();
    expect(within(box).getAllByRole("listitem").length).toBeGreaterThan(0);
    await click("Compris");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(SEEN)).toBe(latest);
  });

  it("s'affiche aussi à qui vient d'une version sans ce suivi", async () => {
    setup();
    expect(await news()).toBeInTheDocument();
  });

  it.each([
    ["1.10.0", ["Ton bilan et ta note contre ton adversaire", "Rangs remis à zéro : « Auto » garde ton palier", "Les nouveautés à chaque mise à jour"]],
    ["1.11.0", ["Ton bilan et ta note contre ton adversaire", "Rangs remis à zéro : « Auto » garde ton palier"]],
  ])("de %s à 1.12.0 : ce qui a changé depuis, en trois lignes au plus", async (from, lines) => {
    localStorage.setItem(SEEN, from);
    setup({}, idle(), "1.12.0");
    const box = await news();
    expect(within(box).getAllByRole("listitem").map((li) => li.textContent)).toEqual(lines);
  });

  it("la version qui sera publiée a sa note, courte", () => {
    const { version } = JSON.parse(tauriConf) as { version: string };
    // Manquante : ajouter la version en tête de NOTES, dans news.ts.
    expect(NOTES.map((n) => n.version)).toContain(version);
    for (const { lines } of NOTES) {
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.length).toBeLessThanOrEqual(3);
    }
  });

  it("ne revient pas pour la même version", async () => {
    localStorage.setItem(SEEN, latest);
    setup();
    await settle();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["sélection", { phase: "champSelect", lcu: "champ_select" }],
    ["partie", { phase: "inProgress" }],
    ["chargement ou reconnexion", { phase: { other: "GameStart" } }],
    ["vérification de présence", { phase: "readyCheck" }],
  ] as [string, Partial<AppState>][])("rien pendant : %s", async (_, over) => {
    const bridge = setup({}, idle(over));
    await settle();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(localStorage.getItem(SEEN)).toBeNull();
    act(() => bridge.emit(idle()));
    expect(await news()).toBeInTheDocument();
  });

  it("disparaît si une sélection commence, sans être marqué comme lu", async () => {
    const bridge = setup();
    await news();
    act(() => bridge.emit(idle({ phase: "champSelect", lcu: "champ_select" })));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(localStorage.getItem(SEEN)).toBeNull();
  });

  it("se ferme avec Échap", async () => {
    setup();
    await news();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(localStorage.getItem(SEEN)).toBe(latest);
  });
});

describe("notesSince", () => {
  const all = [
    { version: "0.10.0", lines: [] },
    { version: "0.9.1", lines: [] },
    { version: "0.9.0", lines: [] },
  ];
  const versions = (seen: string | null, current: string) => notesSince(seen, current, all).map((n) => n.version);

  it("compare les numéros et non les textes, et ignore les versions à venir", () => {
    expect(versions("0.9.0", "0.10.0")).toEqual(["0.10.0", "0.9.1"]);
    expect(versions("0.9.0", "0.9.5")).toEqual(["0.9.1"]);
    expect(versions("0.10.0", "0.9.0")).toEqual([]);
  });

  it("sans version lue, ne montre que la plus récente", () => {
    expect(versions(null, "0.10.0")).toEqual(["0.10.0"]);
  });
});
