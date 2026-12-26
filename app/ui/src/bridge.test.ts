import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const getVersion = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion }));

import { bridge } from "./bridge";

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
  listen.mockReset();
  getVersion.mockReset().mockResolvedValue("0.3.0");
});

// Noms de commandes et forme des arguments : contrat avec `app/src-tauri/src/commands/*`.
describe("pont Tauri : commandes", () => {
  it("get_state, import_now : sans argument", async () => {
    await bridge.getState();
    await bridge.importNow();
    expect(invoke.mock.calls).toEqual([["get_state"], ["import_now"]]);
  });

  it("set_role envoie { role }", async () => {
    await bridge.setRole("mid");
    expect(invoke).toHaveBeenCalledWith("set_role", { role: "mid" });
  });

  it("set_opponent envoie { championId }", async () => {
    await bridge.setOpponent(245);
    expect(invoke).toHaveBeenCalledWith("set_opponent", { championId: 245 });
  });

  it("get_settings et set_settings envoient { settings }", async () => {
    const settings = { serverUrl: "http://nas" } as never;
    await bridge.getSettings();
    await bridge.setSettings(settings);
    expect(invoke).toHaveBeenNthCalledWith(1, "get_settings");
    expect(invoke).toHaveBeenNthCalledWith(2, "set_settings", { settings });
  });

  it("check_update et install_update : sans argument", async () => {
    await bridge.checkUpdate();
    await bridge.installUpdate();
    expect(invoke.mock.calls).toEqual([["check_update"], ["install_update"]]);
  });

  it("import_invite envoie { link, confirmed }", async () => {
    await bridge.importInvite("hpl://join?server=http%3A%2F%2Fnas&key=k", true);
    expect(invoke).toHaveBeenCalledWith("import_invite", {
      link: "hpl://join?server=http%3A%2F%2Fnas&key=k",
      confirmed: true,
    });
  });

  it("getVersion lit la version de l'application", async () => {
    await expect(bridge.getVersion()).resolves.toBe("0.3.0");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("profil : get_my_riot_id, get_catalog sans argument", async () => {
    await bridge.getMyRiotId();
    await bridge.getCatalog();
    expect(invoke.mock.calls).toEqual([["get_my_riot_id"], ["get_catalog"]]);
  });

  it("get_profile envoie gameName et tagLine (camelCase, converti côté Rust)", async () => {
    await bridge.getProfile("Lavande", "EUW");
    expect(invoke).toHaveBeenCalledWith("get_profile", { gameName: "Lavande", tagLine: "EUW" });
  });

  it("get_history envoie puuid et start ; get_lp envoie puuid", async () => {
    await bridge.getHistory("p-1", 20, 420);
    await bridge.getLp("p-1");
    expect(invoke).toHaveBeenNthCalledWith(1, "get_history", { puuid: "p-1", start: 20, queue: 420 });
    expect(invoke).toHaveBeenNthCalledWith(2, "get_lp", { puuid: "p-1" });
  });

  it("renvoie la réponse du cœur et propage son erreur", async () => {
    invoke.mockResolvedValueOnce({ points: [] });
    await expect(bridge.getLp("p-1")).resolves.toEqual({ points: [] });
    invoke.mockRejectedValueOnce("not_found");
    await expect(bridge.getProfile("Lavande", "EUW")).rejects.toBe("not_found");
  });
});

describe("pont Tauri : évènements", () => {
  it("onState écoute hpl://state et transmet le payload", async () => {
    const unlisten = vi.fn();
    let handler: (e: { payload: unknown }) => void = () => {};
    listen.mockImplementation((_event: string, cb: typeof handler) => {
      handler = cb;
      return Promise.resolve(unlisten);
    });
    const cb = vi.fn();
    const stop = bridge.onState(cb);
    expect(listen).toHaveBeenCalledWith("hpl://state", expect.any(Function));
    handler({ payload: { lcu: "connected" } });
    expect(cb).toHaveBeenCalledWith({ lcu: "connected" });
    await Promise.resolve();
    stop();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("onUpdate écoute hpl://update", () => {
    listen.mockReturnValue(Promise.resolve(vi.fn()));
    bridge.onUpdate(vi.fn());
    expect(listen).toHaveBeenCalledWith("hpl://update", expect.any(Function));
  });

  it("se désabonner avant que listen réponde libère quand même l'écouteur", async () => {
    const unlisten = vi.fn();
    listen.mockReturnValue(Promise.resolve(unlisten));
    const stop = bridge.onState(vi.fn());
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("commandes champion : championId + filtres", async () => {
    await bridge.getChampionStats(103, "mid", "GOLD", null);
    await bridge.getChampionPatches(103, null, null, null);
    await bridge.getChampionMatchups(103, "mid", "GOLD", "PLATINUM");
    await bridge.getChampionAverages(103, "mid", null, null);
    expect(invoke.mock.calls).toEqual([
      ["get_champion_stats", { championId: 103, role: "mid", tier: "GOLD", max: null }],
      ["get_champion_patches", { championId: 103, role: null, tier: null, max: null }],
      ["get_champion_matchups", { championId: 103, role: "mid", tier: "GOLD", max: "PLATINUM" }],
      ["get_champion_averages", { championId: 103, role: "mid", tier: null, max: null }],
    ]);
  });
});

describe("récap de fin de partie", () => {
  it("get_recap sans argument, évènement hpl://recap", async () => {
    listen.mockResolvedValue(() => {});
    await bridge.getRecap();
    bridge.onRecap(() => {});
    expect(invoke.mock.calls).toEqual([["get_recap"]]);
    expect(listen).toHaveBeenCalledWith("hpl://recap", expect.any(Function));
  });
});
