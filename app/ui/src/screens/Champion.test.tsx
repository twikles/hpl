import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import Champion from "./Champion";
import { sampleState as mkState } from "../fixtures";
import type { PlayerView } from "../player";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleState, sampleTierlist, samplePatchChanges } from "../fixtures";
import type { PatchChanges } from "../generated/PatchChanges";
import { fakeBridge, type FakeBridge } from "../testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

function start(bridge: FakeBridge, initialTab?: string) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab as never} />
    </BridgeContext.Provider>,
  );
}

async function openChampion(bridge: FakeBridge, name: string, beforeOpen?: () => void) {
  start(bridge);
  await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
  await screen.findByRole("table");
  beforeOpen?.();
  await userEvent.click((await screen.findAllByRole("button", { name: `Ouvrir la page de ${name}` }))[0]!);
}

describe("Page champion", () => {
  it("s'ouvre depuis la tier list : voies avec % de jeu, taux et écart au patch précédent", async () => {
    await openChampion(idle(), "Ahri");
    const main = await screen.findByRole("main", { name: "Ahri" });
    const lanes = await within(main).findByRole("region", { name: "Voies" });
    const items = within(lanes).getAllByRole("listitem");
    // 900 parties mid + 100 support : 90 % / 10 %.
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/Mid · 90,0\s%/);
    expect(items[0]).toHaveTextContent(/Victoires 54,0\s%/);
    expect(items[0]).toHaveTextContent(/pt vs patch précédent/);
    expect(items[1]).toHaveTextContent(/Support · 10,0\s%/);
  });

  it("pas de patch précédent : aucun écart affiché", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockResolvedValueOnce(sampleTierlist({ previousPatch: null })));
    const lanes = await screen.findByRole("region", { name: "Voies" });
    expect(lanes).not.toHaveTextContent(/vs patch précédent/);
  });

  it("le retour ramène à la tier list", async () => {
    await openChampion(idle(), "Ahri");
    await userEvent.click(await screen.findByRole("button", { name: "Retour à la tier list" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("changements du patch du champion, avec mot en plus de la flèche", async () => {
    await openChampion(idle(), "Ahri");
    const sec = await screen.findByRole("region", { name: "Changements du patch 26.10" });
    expect(within(sec).getByText("Armure")).toBeInTheDocument();
    expect(within(sec).getAllByText("en baisse").length).toBeGreaterThan(0);
  });

  it("champion sans changement : message ; ancien serveur : section absente", async () => {
    await openChampion(idle(), "Orianna");
    expect(await screen.findByText(/Aucun changement de statistique pour ce champion/)).toBeInTheDocument();
  });

  it("ancien serveur (not_found) : pas de section changements", async () => {
    const b = idle();
    b.getPatchChanges.mockRejectedValue("not_found");
    await openChampion(b, "Ahri");
    await screen.findByRole("region", { name: "Voies" });
    expect(screen.queryByRole("region", { name: /Changements du patch/ })).not.toBeInTheDocument();
  });

  it("build et « Importer ce build » seulement pour le champion en sélection", async () => {
    const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
    await openChampion(b, "Ahri");
    const build = await screen.findByRole("region", { name: "Build du patch" });
    const button = within(build).getByRole("button", { name: "Importer ce build" });
    await userEvent.click(button);
    expect(b.importNow).toHaveBeenCalled();
  });

  it("autre champion que celui de la sélection : explication, pas d'import", async () => {
    const b = fakeBridge(sampleState({ lcu: "connected", phase: "idle" }));
    await openChampion(b, "Orianna");
    const build = await screen.findByRole("region", { name: "Build du patch" });
    expect(within(build).getByText(/pendant la sélection de ce champion/)).toBeInTheDocument();
    expect(within(build).queryByRole("button", { name: "Importer ce build" })).not.toBeInTheDocument();
  });

  it("aucune partie pour ce champion : état vide", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockResolvedValueOnce(sampleTierlist({ entries: [] })));
    expect(await screen.findByText(/Pas encore de parties analysées pour ce champion/)).toBeInTheDocument();
  });

  it("serveur injoignable : alerte", async () => {
    const b = idle();
    await openChampion(b, "Ahri", () => b.getTierlist.mockRejectedValueOnce("unreachable"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
  });

  it("sans champion choisi : invitation à passer par la tier list", async () => {
    start(idle(), "champion");
    expect(await screen.findByText(/ouvre-en un depuis la tier list/)).toBeInTheDocument();
  });

  it("Sidebar : la tier list reste l'entrée active pendant la page champion", async () => {
    await openChampion(idle(), "Ahri");
    await screen.findByRole("main", { name: "Ahri" });
    expect(screen.getByRole("button", { name: "Tier list & Builds" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Tableau de bord" })).not.toHaveAttribute("aria-current");
  });

  it("réponse tardive des changements après un changement de champion : ignorée", async () => {
    const bridge = idle();
    let late!: (p: PatchChanges) => void;
    bridge.getPatchChanges.mockImplementationOnce(() => new Promise<PatchChanges>((r) => (late = r)));
    const props = (championId: number) => ({
      state: mkState({ lcu: "connected", phase: "idle", selection: null, stats: null }),
      player: {} as PlayerView,
      catalog: sampleCatalog(),
      onSearch: () => {},
      onBack: () => {},
      onSettings: () => {},
      onNavigate: () => {},
      championId,
      onChampion: () => {},
      match: null,
      onMatch: () => {},
    });
    const ui = (id: number) => (
      <BridgeContext.Provider value={bridge}>
        <Champion {...props(id)} />
      </BridgeContext.Provider>
    );
    const { rerender } = render(ui(103));
    rerender(ui(266));
    await screen.findByRole("region", { name: "Changements du patch 26.10" });
    await act(async () => late(samplePatchChanges()));
    // Ahri (103) avait des changements d'armure ; la page affiche Aatrox.
    expect(screen.queryByText("Armure")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Changements du patch 26.10" })).toHaveTextContent("mystere");
  });
});

describe("Page champion : matchups et courbe", () => {
  it("affiche les duels et les patchs servis", async () => {
    const b = idle();
    b.getChampionMatchups.mockResolvedValue({
      championId: 103,
      role: "mid",
      patch: "26.10",
      fromPreviousPatch: false,
      bracket: "DIAMOND",
      bracketMax: null,
      games: 400,
      matchups: [],
      best: [{ opponentId: 238, games: 80, winRate: 0.56 }],
      worst: [],
    });
    b.getChampionPatches.mockResolvedValue({
      championId: 103,
      role: null,
      bracket: "DIAMOND",
      bracketMax: null,
      points: [{ patch: "26.9", games: 0, winRate: 0, pickRate: 0, banRate: 0.2, lowData: true }],
    });
    await openChampion(b, "Ahri");
    const duels = await screen.findByRole("region", { name: "Matchups" });
    expect(duels).toHaveTextContent(/56,0\s%/);
    expect(duels).toHaveTextContent("Aucun duel de ce côté.");
    const trend = await screen.findByRole("region", { name: "Évolution par patch" });
    const row = within(trend).getByRole("row", { name: /26\.9/ });
    expect(row).toHaveTextContent("échantillon faible");
    expect(row).toHaveTextContent("—");
  });

  it("sans donnée : message pour les duels, pas de courbe", async () => {
    await openChampion(idle(), "Ahri");
    expect(await screen.findByText(/Pas encore assez de parties pour comparer/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Évolution par patch" })).not.toBeInTheDocument();
  });
});
