import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeBridge, sampleAccount, type FakeBridge } from "../../testing";
import { forgetSeason, useLinkedSeasons } from "./linked-seasons";

const acc = (name: string, puuid = `puuid-${name}`) => ({ ...sampleAccount(name), puuid });
const answered = () => {
  const bridge = fakeBridge(null);
  const progress = { state: "listing" as const, seasonStart: 0, total: 0, imported: 0, pending: 0, unavailable: 0, truncated: false, syncedAt: null };
  bridge.requestSeasonImport.mockResolvedValue(progress);
  bridge.getSeasonStats.mockImplementation((puuid) =>
    Promise.resolve({ puuid, queue: null, import: progress, games: 0, wins: 0, losses: 0, kills: 0, deaths: 0, assists: 0, kda: 0, champions: [], roles: [] }),
  );
  return bridge;
};
const show = (bridge: FakeBridge, list = [acc("A"), acc("B"), acc("C", "")]) => renderHook(() => useLinkedSeasons(bridge, list, "puuid-A"));

describe("saison des comptes liés", () => {
  it("demande une fois chaque autre compte connu, et le lit pour garder sa place", async () => {
    const bridge = answered();
    show(bridge).unmount();
    show(bridge);
    // Une demande jamais lue perd sa place après un jour côté serveur.
    await vi.waitFor(() => expect(bridge.getSeasonStats).toHaveBeenCalledWith("puuid-B", null));
    expect(bridge.requestSeasonImport.mock.calls).toEqual([["puuid-B"]]);
  });

  it("une demande ratée est retentée au prochain affichage", async () => {
    const bridge = answered();
    bridge.requestSeasonImport.mockRejectedValueOnce("unreachable");
    show(bridge).unmount();
    await vi.waitFor(() => expect(bridge.requestSeasonImport).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    show(bridge);
    await vi.waitFor(() => expect(bridge.getSeasonStats).toHaveBeenCalledTimes(1));
    expect(bridge.requestSeasonImport).toHaveBeenCalledTimes(2);
  });

  it("un compte retiré n'est plus suivi, et peut être redemandé s'il revient", async () => {
    const bridge = answered();
    bridge.cancelSeasonImport.mockRejectedValue("unreachable");
    show(bridge).unmount();
    await vi.waitFor(() => expect(bridge.getSeasonStats).toHaveBeenCalledTimes(1));
    await forgetSeason(bridge, "puuid-B");
    expect(bridge.cancelSeasonImport).toHaveBeenCalledWith("puuid-B");
    show(bridge);
    await vi.waitFor(() => expect(bridge.requestSeasonImport).toHaveBeenCalledTimes(2));
  });
});
