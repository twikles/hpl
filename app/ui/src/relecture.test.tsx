import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleProfile, sampleState, sampleStats } from "./fixtures";
import type { PlayerProfile } from "./generated/PlayerProfile";
import { usePlayer } from "./player";
import { fakeBridge, type FakeBridge } from "./testing";

const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));
const idle = (over: Parameters<typeof sampleState>[0] = {}) =>
  sampleState({ lcu: "connected", phase: "idle", queueId: null, selection: null, stats: null, ...over });
const show = (bridge: FakeBridge, tab?: "tierlist") =>
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
    </BridgeContext.Provider>,
  );

describe("relecture discrète du profil", () => {
  it("arrivée pendant un rechargement puis ratée, elle ne laisse pas l'attente à l'écran", async () => {
    const bridge = fakeBridge(idle());
    const account = { riotId: { gameName: "Lavande", tagLine: "EUW" } } as never;
    const { result } = renderHook(() => usePlayer(bridge, null, true, account));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    bridge.getProfile.mockReturnValueOnce(new Promise<PlayerProfile>(() => {}));
    act(() => result.current.reload());
    bridge.getProfile.mockRejectedValueOnce("unreachable");
    act(() => result.current.refresh!());
    await wait();
    expect(result.current.status).not.toBe("loading");
  });
});

describe("après une partie, sur l'Accueil", () => {
  it("la liste des parties est relue avec le rang, sans repasser par l'attente", async () => {
    const bridge = fakeBridge(idle());
    show(bridge);
    await screen.findByText(sampleProfile().solo!.lp + " LP");
    await wait();
    act(() => bridge.emit(idle({ phase: "inProgress" })));
    // « En cours » s'est ouvert tout seul : retour à l'Accueil pendant la partie.
    await userEvent.click(screen.getByRole("button", { name: "Tableau de bord" }));
    await wait();
    const before = bridge.getHistory.mock.calls.length;
    bridge.getHistory.mockRejectedValue("unreachable");
    act(() => bridge.emit(idle({ phase: "lobby" })));
    expect(document.querySelector(".dmatch-col [aria-busy]")).toBeNull();
    await wait();
    expect(bridge.getHistory.mock.calls.length).toBeGreaterThan(before);
    // Relecture ratée : les parties déjà montrées restent.
    expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull();
  });
});

describe("fiche champion : import refusé par le client", () => {
  it("le dit, avec la raison, quand le résultat arrive par l'état", async () => {
    const bridge = fakeBridge(idle({ selection: sampleState().selection, stats: sampleState().stats }));
    bridge.getChampionStats.mockImplementation((_id, role) => Promise.resolve({ ...sampleStats(), role: role! } as never));
    show(bridge, "tierlist");
    await userEvent.click((await screen.findAllByRole("button", { name: /Ahri/ }))[0]!);
    await wait();
    await userEvent.click(screen.getByRole("button", { name: "Importer ce build" }));
    act(() =>
      bridge.emit(
        idle({
          selection: sampleState().selection,
          stats: sampleState().stats,
          lastImport: { atMs: Date.now(), result: { runes: "error", spells: "ok", items: "ok", runesError: "plus de page libre" } },
        }),
      ),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("L'import a échoué.");
    expect(alert).toHaveTextContent("plus de page libre");
  });
});
