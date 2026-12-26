import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsContext, type Accounts } from "../account";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleHistory, sampleRecap, sampleState } from "../fixtures";
import type { AppState } from "../generated/AppState";
import type { PlayerScore } from "../generated/PlayerScore";
import type { TabProps } from "../tabs";
import { fakeBridge, type FakeBridge } from "../testing";
import Recap, { forgetScores } from "./Recap";
import { TABS } from "../tabs";

beforeEach(forgetScores);

const props = (over: Partial<AppState> = {}): TabProps => ({
  state: sampleState({ lcu: "connected", phase: "idle", selection: null, ...over }),
  player: null as never,
  catalog: sampleCatalog(),
  onSearch: vi.fn(),
  onBack: vi.fn(),
  onSettings: vi.fn(),
  onNavigate: vi.fn(),
  championId: null,
  onChampion: vi.fn(), onMatchups: vi.fn(),
  match: null,
  onMatch: vi.fn(),
});

function setup(bridge: FakeBridge = fakeBridge(null), over: Partial<AppState> = {}) {
  render(
    <BridgeContext.Provider value={bridge}>
      <Recap {...props(over)} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const stat = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;

const score: PlayerScore = {
  puuid: "puuid-me",
  score: 7.8,
  points: 78,
  rank: 3,
  axes: { combat: null, survival: null, vision: null, objectives: null, farm: null },
  bestOfTeam: false,
  badge: null,
};

const withScore = (bridge: FakeBridge, matchId: string) =>
  bridge.getHistory.mockImplementation((puuid, start) =>
    Promise.resolve({ ...sampleHistory(start, puuid), scores: [{ matchId, players: [score] }] }),
  );

describe("Récap", () => {
  it("vide hors partie, puis rempli par l'évènement, puis vidé", async () => {
    const bridge = fakeBridge(null);
    bridge.getHistory.mockImplementation((puuid, start) => Promise.resolve({ ...sampleHistory(start, puuid), matches: [] }));
    setup(bridge);
    expect(await screen.findByText("Le récap s'affiche à la fin d'une partie.")).toBeInTheDocument();
    act(() => bridge.emitRecap(sampleRecap()));
    expect(screen.getByText("Victoire")).toBeInTheDocument();
    expect(screen.getByText("Classée solo/duo · 30:35")).toBeInTheDocument();
    expect(within(stat("Éliminations / morts / assistances")).getByText("8 / 2 / 11")).toBeInTheDocument();
    expect(within(stat("Éliminations / morts / assistances")).getByText("KDA 9,50")).toBeInTheDocument();
    expect(within(stat("Sbires")).getByText("6,3 par minute")).toBeInTheDocument();
    expect(within(stat("Or")).getByText(/13.250/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Objets" })).getAllByRole("listitem")).toHaveLength(2);
    act(() => bridge.emitRecap(null));
    expect(screen.getByText("Le récap s'affiche à la fin d'une partie.")).toBeInTheDocument();
  });

  it("en fin de partie sans chiffres, le dit sans inventer", async () => {
    setup(fakeBridge(null), { phase: "endOfGame" });
    expect(await screen.findByText("Les chiffres de la partie ne sont pas encore disponibles.")).toBeInTheDocument();
  });

  it("un chiffre absent reste un tiret, jamais zéro", async () => {
    const bridge = fakeBridge(null);
    bridge.getRecap.mockResolvedValue(sampleRecap({ win: null, gold: null, cs: null, kills: null }));
    setup(bridge);
    expect(await screen.findByText("Résultat inconnu")).toBeInTheDocument();
    for (const label of ["Or", "Sbires", "Éliminations / morts / assistances"]) {
      expect(within(stat(label)).getByText("\u2014")).toBeInTheDocument();
    }
  });

  it("défaite en couleur neutre, partie annulée sans note", async () => {
    const bridge = setup();
    act(() => bridge.emitRecap(sampleRecap({ win: false })));
    expect(screen.getByText("Défaite")).not.toHaveClass("win");
    act(() => bridge.emitRecap(sampleRecap({ win: null, remake: true, gameId: 2 })));
    expect(screen.getByText("Partie annulée")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Note de la partie" })).not.toBeInTheDocument();
  });

  it("affiche la note de la partie retrouvée dans l'historique", async () => {
    const bridge = fakeBridge(null);
    withScore(bridge, "EUW1_7000000001");
    bridge.getRecap.mockResolvedValue(sampleRecap());
    setup(bridge);
    expect(await screen.findByText("Note 78 sur 100")).toBeInTheDocument();
    expect(screen.getByText("78")).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenCalledWith("Lavande", "EUW");
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
    // La partie attendue est donnée au serveur, pour qu'il ne réponde pas avec son cache.
    expect(bridge.getHistory).toHaveBeenCalledWith("puuid-me", 0, null, 7000000001);
  });

  it("partie pas encore chez Riot : message, puis Réessayer", async () => {
    const bridge = fakeBridge(null);
    withScore(bridge, "EUW1_17000000001"); // un autre id qui finit par les mêmes chiffres
    bridge.getRecap.mockResolvedValue(sampleRecap());
    setup(bridge);
    expect(await screen.findByText(/La note n'est pas encore disponible/)).toBeInTheDocument();
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
    withScore(bridge, "EUW1_7000000001");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("78")).toBeInTheDocument();
  });

  it("la réponse tardive de getRecap n'écrase pas l'évènement", async () => {
    const bridge = fakeBridge(null);
    let answer!: (r: null) => void;
    bridge.getRecap.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    setup(bridge);
    act(() => bridge.emitRecap(sampleRecap()));
    await act(async () => answer(null));
    expect(screen.getByText("Victoire")).toBeInTheDocument();
  });

  it("la note sans place parmi les dix joueurs, même pour la meilleure", async () => {
    const bridge = fakeBridge(null);
    bridge.getHistory.mockImplementation((puuid, start) =>
      Promise.resolve({ ...sampleHistory(start, puuid), scores: [{ matchId: "EUW1_7000000001", players: [{ ...score, rank: 1 }] }] }),
    );
    bridge.getRecap.mockResolvedValue(sampleRecap());
    setup(bridge);
    expect(await screen.findByText(/^Note \d+ sur 100$/)).toBeInTheDocument();
    expect(screen.queryByText(/(1er|\de) de la partie/)).not.toBeInTheDocument();
  });

  it("partie personnalisée ou d'entraînement : message adapté, aucune demande de note", async () => {
    const bridge = setup(fakeBridge(null), { phase: "endOfGame", queueId: 3140 });
    expect(await screen.findByText(/pas donné de récap pour cette partie personnalisée/)).toBeInTheDocument();
    act(() => bridge.emitRecap(sampleRecap({ custom: true })));
    expect(screen.getByText("Pas de note pour une partie personnalisée ou d'entraînement.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
    expect(bridge.getHistory).not.toHaveBeenCalled();
  });

  it("accessibilité : un titre de page même sans récap", async () => {
    setup();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(/Récap de la partie|Victoire|Défaite/);
  });

  it("accessibilité : la note est annoncée, et « Réessayer » garde le focus", async () => {
    const bridge = fakeBridge(null);
    withScore(bridge, "EUW1_1");
    bridge.getRecap.mockResolvedValue(sampleRecap());
    setup(bridge);
    const button = await screen.findByRole("button", { name: "Réessayer" });
    withScore(bridge, "EUW1_7000000001");
    button.focus();
    await userEvent.keyboard("{Enter}");
    const note = await screen.findByText("Note 78 sur 100");
    expect(note.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole("region", { name: "Note de la partie" })).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("accessibilité : un chiffre absent se lit « inconnu »", async () => {
    const bridge = fakeBridge(null);
    bridge.getRecap.mockResolvedValue(sampleRecap({ gold: null }));
    setup(bridge);
    await screen.findByText("Victoire");
    expect(within(stat("Or")).getByText("inconnu")).toHaveClass("sr-only");
    expect(within(stat("Or")).getByText("\u2014")).toHaveAttribute("aria-hidden", "true");
  });

  it("montre les LP gagnés ou perdus avec le rang avant et après, sans rouge ni accent sur une perte", async () => {
    const bridge = setup();
    const gold = (division: string, lp: number) => ({ tier: "GOLD", division, lp });
    act(() => bridge.emitRecap(sampleRecap()));
    expect(screen.queryByRole("region", { name: "Points de ligue" })).not.toBeInTheDocument();
    act(() => bridge.emitRecap(sampleRecap({ lp: { before: gold("II", 90), after: gold("I", 8), delta: 18 } })));
    const card = screen.getByRole("region", { name: "Points de ligue" });
    expect(card.textContent).toContain("+18\u00a0LP");
    expect(card.textContent).toContain("Or II · 90\u00a0LP \u2192puis Or I · 8\u00a0LP");
    expect(within(card).getByText(/^\+18/)).toHaveClass("win");
    act(() => bridge.emitRecap(sampleRecap({ lp: { before: gold("I", 20), after: gold("I", 5), delta: -15 } })));
    expect(within(screen.getByRole("region", { name: "Points de ligue" })).getByText(/^\u221215/)).not.toHaveClass("win");
  });

  it("accessibilité : la flèche entre les deux rangs se lit « puis »", async () => {
    const bridge = setup();
    const gold = (lp: number) => ({ tier: "GOLD", division: "II", lp });
    act(() => bridge.emitRecap(sampleRecap({ lp: { before: gold(40), after: gold(58), delta: 18 } })));
    const card = screen.getByRole("region", { name: "Points de ligue" });
    expect(within(card).getByText("\u2192")).toHaveAttribute("aria-hidden", "true");
    expect(within(card).getByText("puis")).toHaveClass("sr-only");
  });
});

describe("Récap : chargement et note gardée", () => {
  it("sans catalogue : des blocs d'attente, aucun identifiant brut", async () => {
    const bridge = fakeBridge(null);
    render(
      <BridgeContext.Provider value={bridge}>
        <Recap {...props()} catalog={null} />
      </BridgeContext.Provider>,
    );
    act(() => bridge.emitRecap(sampleRecap({ championId: 41, items: [1018, 3508] })));
    const main = screen.getByRole("main");
    expect(main.textContent).not.toMatch(/#41|1018|3508/);
    expect(main.querySelectorAll(".skel").length).toBeGreaterThan(2);
  });

  it("une note déjà calculée reste affichée quand le serveur ne la redonne pas", async () => {
    const recap = sampleRecap({ gameId: 4242 });
    const bridge = fakeBridge(null);
    withScore(bridge, "EUW1_4242");
    setup(bridge);
    act(() => bridge.emitRecap(recap));
    expect(await screen.findByText("Note 78 sur 100")).toBeInTheDocument();
    cleanup();
    const later = fakeBridge(null);
    later.getHistory.mockRejectedValue("unreachable");
    setup(later);
    act(() => later.emitRecap(recap));
    expect(await screen.findByText("Note 78 sur 100")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument();
  });
});

describe("Récap : illustration", () => {
  it("la grande image du champion joué, comme la partie ouverte depuis l'historique ; presque effacée sans partie", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getCatalog.mockResolvedValue(sampleCatalog());
    bridge.getProfile.mockRejectedValue("not_found");
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="recap" />
      </BridgeContext.Provider>,
    );
    await vi.waitFor(() => expect(document.querySelector(".scene")).toHaveClass("veil"));
    act(() => bridge.emitRecap(sampleRecap({ championId: 103 })));
    await vi.waitFor(() => expect(document.querySelector(".scene.wide img:last-child")).toHaveAttribute("src", expect.stringContaining("/centered/Ahri_0.jpg")));
    act(() => bridge.emitRecap(null));
    await vi.waitFor(() => expect(document.querySelector(".scene")).toHaveClass("veil"));
  });
});

describe("Récap : catalogue", () => {
  it("l'onglet demande le catalogue des noms et des images", () => {
    expect(TABS.find((d) => d.id === "recap")).toMatchObject({ usesCatalog: true });
  });
});

describe("Récap : détail de la dernière partie", () => {
  const found = () => sampleHistory(0, "puuid-me").matches[0]!;
  const gameOf = (matchId: string) => Number(matchId.split("_")[1]);

  it("la partie retrouvée s'affiche sur l'écran d'après-partie, sans bouton de retour", async () => {
    const match = found();
    const bridge = fakeBridge(null);
    bridge.getRecap.mockResolvedValue(sampleRecap({ gameId: gameOf(match.matchId) }));
    setup(bridge);
    expect(await screen.findByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retour/ })).not.toBeInTheDocument();
  });

  it("sans fin de partie récente : la dernière partie de l'historique", async () => {
    setup();
    expect(await screen.findByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
  });
});

describe("Récap : compte actif", () => {
  const main = { gameName: "Principal", tagLine: "EUW" };
  const second = { gameName: "Lavande", tagLine: "EUW" }; // le compte du client dans `sampleRecap`

  const accounts = (active: typeof main | undefined) =>
    ({
      state: active && { accounts: [{ riotId: main }, { riotId: second }], active },
      active: { riotId: active, source: null, account: null },
      switchTo: vi.fn().mockResolvedValue(undefined),
    }) as unknown as Accounts;

  function show(value: Accounts, bridge = fakeBridge(null)) {
    bridge.getMyRiotId.mockResolvedValue({ riotId: second, source: "client" });
    const ui = (v: Accounts) => (
      <BridgeContext.Provider value={bridge}>
        <AccountsContext.Provider value={v}>
          <Recap {...props()} />
        </AccountsContext.Provider>
      </BridgeContext.Provider>
    );
    const { rerender } = render(ui(value));
    return { bridge, update: (v: Accounts) => rerender(ui(v)) };
  }

  it("sans fin de partie : l'historique du compte actif, pas celui du client, et le dit", async () => {
    const { bridge } = show(accounts(main));
    expect(await screen.findByText(/Dernière partie de l'historique de Principal#EUW/)).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenCalledWith("Principal", "EUW");
    expect(bridge.getProfile).not.toHaveBeenCalledWith("Lavande", "EUW");
    expect(screen.getByLabelText(/parties personnalisées et d'entraînement n'entrent pas dans l'historique/)).toBeInTheDocument();
  });

  it("attend de connaître le compte actif avant de lire quoi que ce soit", async () => {
    const { bridge, update } = show(accounts(undefined));
    await act(async () => {});
    expect(bridge.getProfile).not.toHaveBeenCalled();
    update(accounts(main));
    expect(await screen.findByText(/Principal#EUW/)).toBeInTheDocument();
  });

  it("partie finie sur le compte actif : « vient de finir », avec le compte", async () => {
    const bridge = fakeBridge(null);
    bridge.getRecap.mockResolvedValue(sampleRecap());
    show(accounts(second), bridge);
    expect(await screen.findByText(/La partie qui vient de finir, sur Lavande#EUW/)).toBeInTheDocument();
  });

  it("partie finie sur un autre compte : le récap reste sur le compte actif, le signale et propose de basculer", async () => {
    const bridge = fakeBridge(null);
    bridge.getRecap.mockResolvedValue(sampleRecap());
    const value = accounts(main);
    show(value, bridge);
    expect(await screen.findByText(/a été jouée sur Lavande#EUW, pas sur le compte actif/)).toBeInTheDocument();
    expect(await screen.findByText(/Dernière partie de l'historique de Principal#EUW/)).toBeInTheDocument();
    expect(bridge.getProfile).not.toHaveBeenCalledWith("Lavande", "EUW");
    await userEvent.click(screen.getByRole("button", { name: "Passer sur Lavande#EUW" }));
    expect(value.switchTo).toHaveBeenCalledWith(second);
  });

  it("changer de compte ne ressert pas la dernière partie du précédent", async () => {
    const bridge = fakeBridge(null);
    const { update } = show(accounts(main), bridge);
    await screen.findByText(/historique de Principal#EUW/);
    bridge.getProfile.mockImplementation(() => new Promise(() => {}));
    update(accounts(second));
    expect(screen.queryByText(/historique de/)).not.toBeInTheDocument();
    expect(screen.queryByText("Dégâts infligés")).not.toBeInTheDocument();
    expect(document.querySelector(".recap.postgame")).toBeNull();
  });
});

describe("Récap : hors Faille à cinq contre cinq", () => {
  it.each([450, 900, 1700, 1900, 1020, 850])("file %i : le détail ordinaire, sans après-partie", async (queueId) => {
    const base = sampleHistory(0, "puuid-me").matches[0]!;
    const bridge = fakeBridge(null);
    bridge.getHistory.mockImplementation((puuid, start) => Promise.resolve({ ...sampleHistory(start, puuid), matches: [{ ...base, queueId }] }));
    setup(bridge);
    await screen.findByRole("main");
    await vi.waitFor(() => expect(document.querySelector(".recap.detail")).not.toBeNull());
    expect(document.querySelector(".recap.postgame")).toBeNull();
  });
});

describe("Récap : ta prochaine mission", () => {
  function bridgeWithGames() {
    const base = sampleHistory(0, "puuid-me").matches[0]!;
    const matches = Array.from({ length: 8 }, (_, i) => ({
      ...base,
      matchId: `EUW1_${900 - i}`,
      gameCreation: base.gameCreation - i * 3_600_000,
      queueId: 420,
      participants: base.participants.map((p) => (p.puuid === "puuid-me" ? { ...p, championId: 103, role: "mid" as const, deaths: 9 + (i % 2) } : p)),
    }));
    const bridge = fakeBridge(null);
    bridge.getHistory.mockImplementation((puuid, start) => Promise.resolve({ ...sampleHistory(start, puuid), matches }));
    return bridge;
  }

  it("après la partie, sans lecture d'historique de plus", async () => {
    const bridge = setup(bridgeWithGames());
    expect(await screen.findByText("Reste sous 7 morts")).toBeInTheDocument();
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
  });

  it.each(["champSelect", "inProgress", { other: "GameStart" }, { other: "Reconnect" }] as const)("aucun conseil pendant %s", async (phase) => {
    setup(bridgeWithGames(), { phase });
    await screen.findByRole("heading", { level: 2, name: "Tableau des scores" });
    await act(async () => {});
    expect(screen.queryByText("Reste sous 7 morts")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Le fil de la partie" })).not.toBeInTheDocument();
  });
});
