import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, sampleLiveGame, sampleProfile } from "../../fixtures";
import type { Friend } from "../../generated/Friend";
import { fakeBridge, type FakeBridge } from "../../testing";
import Friends from "./Friends";

const friend = (n: number): Friend => ({
  puuid: `puuid-Ami${n}`,
  riotId: { gameName: `Ami${n}`, tagLine: "EUW" },
  profileIconId: 1,
  addedAtMs: n,
});

function mk(n: number) {
  const bridge = fakeBridge(null);
  bridge.listFriends.mockResolvedValue(Array.from({ length: n }, (_, i) => friend(i + 1)));
  return bridge;
}

/** Une partie où `puuid` joue le champion 103. */
const gameWith = (puuid: string) => {
  const game = sampleLiveGame({ startedAtMs: Date.now() - 852_000 });
  game.participants[0] = { ...game.participants[0]!, puuid, championId: 103 };
  return game;
};

function show(bridge: FakeBridge, variant?: "dash") {
  const onSearch = vi.fn();
  const onNavigate = vi.fn();
  const view = render(
    <BridgeContext.Provider value={bridge}>
      <Friends variant={variant} catalog={sampleCatalog()} onSearch={onSearch} onNavigate={onNavigate} />
    </BridgeContext.Provider>,
  );
  return { ...view, onSearch, onNavigate };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const setVisible = (v: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  setVisible("visible");
  vi.useRealTimers();
});

describe("Amis", () => {
  it("liste vide : explique comment suivre un ami, sans aucun appel", async () => {
    const bridge = mk(0);
    show(bridge);
    expect(await screen.findByText(/depuis son profil/)).toBeInTheDocument();
    expect(bridge.getFriendGame).not.toHaveBeenCalled();
    expect(bridge.getProfile).not.toHaveBeenCalled();
  });

  it("rang et dernière partie ; un seul profil chargé par cycle de 10 min", async () => {
    const bridge = mk(3);
    show(bridge);
    const list = await screen.findByRole("list", { name: "Amis suivis" });
    await wait(1_000);
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText(/Émeraude|Or|Platine|Diamant/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Victoire|Défaite/)).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenCalledTimes(1);
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
    await wait(8 * 60_000);
    expect(bridge.getProfile).toHaveBeenCalledTimes(1);
    await wait(3 * 60_000);
    expect(bridge.getProfile).toHaveBeenCalledTimes(2);
  });

  it("ami en partie : champion, durée, voir la partie ; le nom ouvre le profil", async () => {
    const bridge = mk(2);
    bridge.getFriendGame.mockImplementation((puuid) =>
      puuid === "puuid-Ami2" ? Promise.resolve(gameWith(puuid)) : Promise.reject("not_found"),
    );
    const { onSearch, onNavigate } = show(bridge);
    const live = await screen.findByRole("region", { name: "Amis en partie" });
    expect(within(live).getByText("Ahri")).toBeInTheDocument();
    expect(within(live).getByText(/14:1\d/)).toBeInTheDocument();
    expect(within(live).queryByText("Ami1")).not.toBeInTheDocument();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(within(live).getByRole("button", { name: "Voir la partie de Ami2#EUW" }));
    expect(onSearch).toHaveBeenLastCalledWith({ gameName: "Ami2", tagLine: "EUW" });
    expect(onNavigate).toHaveBeenLastCalledWith("live");
    await user.click(screen.getByRole("button", { name: "Voir le profil de Ami1#EUW" }));
    expect(onSearch).toHaveBeenLastCalledWith({ gameName: "Ami1", tagLine: "EUW" });
    expect(onNavigate).toHaveBeenLastCalledWith("profile");
  });

  it("20 amis : au plus 5 vérifications par fenêtre de 2 min, chacun à son tour", async () => {
    const bridge = mk(20);
    show(bridge);
    await wait(1_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(5);
    await wait(110_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(5);
    await wait(30_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(10);
    await wait(245_000);
    expect(new Set(bridge.getFriendGame.mock.calls.map((c) => c[0])).size).toBe(20);
  });

  it("revenir sur l'écran avant 2 min ne revérifie rien et garde le résultat", async () => {
    const bridge = mk(1);
    bridge.getFriendGame.mockImplementation((puuid) => Promise.resolve(gameWith(puuid)));
    const first = show(bridge);
    await screen.findByRole("region", { name: "Amis en partie" });
    first.unmount();
    await wait(30_000);
    show(bridge);
    await screen.findByRole("region", { name: "Amis en partie" });
    await wait(1_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(1);
  });

  it("écran masqué : aucun appel ; reprise au retour", async () => {
    const bridge = mk(2);
    setVisible("hidden");
    show(bridge);
    await wait(300_000);
    expect(bridge.getFriendGame).not.toHaveBeenCalled();
    expect(bridge.getProfile).not.toHaveBeenCalled();
    act(() => setVisible("visible"));
    await wait(1_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(2);
  });

  it("quota atteint : le cycle s'arrête et le statut est dit indisponible", async () => {
    const bridge = mk(5);
    bridge.getFriendGame.mockRejectedValue("rate_limited");
    show(bridge);
    expect(await screen.findByText(/Statut indisponible/)).toBeInTheDocument();
    await wait(60_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(1);
  });

  it("ami introuvable (Riot ID changé) : on peut le retirer depuis la liste", async () => {
    const bridge = mk(1);
    bridge.getProfile.mockRejectedValue("not_found");
    bridge.removeFriend.mockResolvedValue([]);
    show(bridge);
    const remove = await screen.findByRole("button", { name: "Retirer Ami1#EUW" });
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(remove);
    expect(bridge.removeFriend).toHaveBeenCalledWith("puuid-Ami1");
    expect(await screen.findByText(/depuis son profil/)).toBeInTheDocument();
    // Le bouton retiré du DOM ne fait pas perdre le clavier.
    expect(screen.getByRole("region", { name: "Amis" })).toHaveFocus();
  });

  it("liste illisible : message, aucun appel", async () => {
    const bridge = mk(0);
    bridge.listFriends.mockRejectedValue("corrupt");
    show(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent(/illisible/);
    expect(bridge.getFriendGame).not.toHaveBeenCalled();
  });

  it("fenêtre cachée par la coque : aucun appel tant qu'elle n'est pas réaffichée", async () => {
    const bridge = mk(2);
    bridge.isWindowVisible.mockResolvedValue(false);
    show(bridge);
    await wait(300_000);
    expect(bridge.getFriendGame).not.toHaveBeenCalled();
    expect(bridge.getProfile).not.toHaveBeenCalled();
    act(() => bridge.emitVisible(true));
    await wait(1_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(2);
    act(() => bridge.emitVisible(false));
    await wait(600_000);
    expect(bridge.getFriendGame).toHaveBeenCalledTimes(2);
  });

  it("Riot ID repris par un autre joueur : ami introuvable, rien n'est enregistré", async () => {
    const bridge = mk(1);
    bridge.getProfile.mockResolvedValue(sampleProfile({ puuid: "puuid-un-autre" }));
    show(bridge);
    expect(await screen.findByText(/Profil introuvable/)).toBeInTheDocument();
    expect(bridge.getHistory).not.toHaveBeenCalled();
    expect(localStorage.getItem("hpl.friend.puuid-Ami1")).toBeNull();
  });

  it("échec de « Retirer » : il est dit, l'ami reste", async () => {
    const bridge = mk(1);
    bridge.getProfile.mockRejectedValue("not_found");
    bridge.removeFriend.mockRejectedValue("io");
    show(bridge);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole("button", { name: "Retirer Ami1#EUW" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("n'a pas pu être enregistrée");
    expect(screen.getByRole("button", { name: "Voir le profil de Ami1#EUW" })).toBeInTheDocument();
  });
});

describe("Amis sur le tableau de bord", () => {
  const playing = (bridge: FakeBridge, ...ids: number[]) =>
    bridge.getFriendGame.mockImplementation((puuid) =>
      ids.some((n) => puuid === `puuid-Ami${n}`) ? Promise.resolve(gameWith(puuid)) : Promise.reject("not_found"),
    );
  const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  it("un ami joue : la liste, les rangs et « Retirer » restent accessibles", async () => {
    const bridge = mk(2);
    playing(bridge, 1);
    bridge.getProfile.mockImplementation((name) =>
      name === "Ami2" ? Promise.reject("not_found") : Promise.resolve(sampleProfile({ puuid: `puuid-${name}` })),
    );
    show(bridge, "dash");
    await screen.findByRole("region", { name: "Amis en partie" });
    await user().click(screen.getByRole("button", { name: "Tous les amis" }));
    const list = screen.getByRole("list", { name: "Amis suivis" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    await wait(11 * 60_000);
    expect(within(list).getByRole("button", { name: "Retirer Ami2#EUW" })).toBeInTheDocument();
  });

  it("plus de trois amis en partie : tous joignables", async () => {
    const bridge = mk(5);
    playing(bridge, 1, 2, 3, 4, 5);
    const { onSearch } = show(bridge, "dash");
    const live = await screen.findByRole("region", { name: "Amis en partie" });
    await wait(1_000);
    expect(within(live).getAllByRole("listitem")).toHaveLength(3);
    await user().click(screen.getByRole("button", { name: "+2 en partie" }));
    expect(screen.getAllByRole("button", { name: /^Voir la partie de/ })).toHaveLength(5);
    await user().click(screen.getByRole("button", { name: "Voir la partie de Ami5#EUW" }));
    expect(onSearch).toHaveBeenLastCalledWith({ gameName: "Ami5", tagLine: "EUW" });
  });

  it("l'annonce est la même zone avant et après, avec les noms", async () => {
    const bridge = mk(2);
    const { container } = show(bridge, "dash");
    const zone = container.querySelector("[aria-live]")!;
    expect(zone).toHaveTextContent("");
    playing(bridge, 2);
    await wait(130_000);
    await screen.findByRole("region", { name: "Amis en partie" });
    expect(container.querySelector("[aria-live]")).toBe(zone);
    expect(zone).toHaveTextContent("Amis en partie : Ami2");
  });

  it("un ami qui se met à jouer n'enlève pas le focus posé dans la liste", async () => {
    const bridge = mk(2);
    show(bridge, "dash");
    const name = await screen.findByRole("button", { name: "Voir le profil de Ami1#EUW" });
    act(() => name.focus());
    playing(bridge, 2);
    await wait(130_000);
    expect(name).toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(screen.getByRole("button", { name: "Voir la partie de Ami2#EUW" })).toBeInTheDocument();
  });

  it("la partie d'un panneau qui portait le focus se termine : le focus reste sur la carte", async () => {
    const bridge = mk(1);
    playing(bridge, 1);
    show(bridge, "dash");
    const panel = await screen.findByRole("button", { name: "Voir la partie de Ami1#EUW" });
    act(() => panel.focus());
    playing(bridge);
    await wait(130_000);
    expect(screen.getByRole("region", { name: "Amis" })).toHaveFocus();
  });
});
