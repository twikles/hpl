// Défauts relevés à l'analyse de la 0.47 (A1 à A13).
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import BuildSection from "./components/champion/BuildSection";
import Matchups from "./components/champion/Matchups";
import MatchDetail from "./components/match/MatchDetail";
import {
  ladderEntry,
  sampleCatalog,
  sampleDetails,
  sampleDraft,
  sampleLadder,
  sampleMatch,
  sampleSettings,
  sampleState,
  sampleStats,
  sampleTierlist,
  tierEntry,
} from "./fixtures";
import type { AppState } from "./generated/AppState";
import type { TierListResponse } from "./generated/TierListResponse";
import type { Tab } from "./tabs";
import { fakeBridge, type FakeBridge, openMyProfile, buildTab } from "./testing";
import css from "./theme-source";

const ids = [266, 64, 103, 222, 412, 122, 245, 238, 51, 99];
const roleOf = ["top", "jungle", "mid", "adc", "support", "top", "jungle", "mid", "adc", "support"] as const;
const list = () => sampleTierlist({ entries: ids.map((id, i) => tierEntry(id, roleOf[i]!, { winRate: i < 5 ? 0.53 : 0.49, games: 900, grade: "S" })) });

function start(state: AppState, prepare: (b: FakeBridge) => void = () => {}, tab: Tab = "selection") {
  const bridge = fakeBridge(state, sampleSettings());
  bridge.getTierlist.mockResolvedValue(list());
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const inDraft = (over: Partial<AppState> = {}) => sampleState({ draft: sampleDraft(), ...over });
/** Pendant mon tour de choix : « Ton choix » et les contres sont à l'écran. */
const picking = () => {
  const draft = sampleDraft({ phase: "BAN_PICK", myTurn: true });
  draft.allies = draft.allies.map((p) => (p.me ? { ...p, championId: 0 } : p));
  return sampleState({ selection: null, stats: null, labels: null, draft });
};
const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null });
const never = () => new Promise<never>(() => {});
const rule = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector} {`)).join("\n");

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

/** Le bandeau d'une équipe : son titre, son winrate moyen et ses cinq places. */
const team = (list: HTMLElement) => list.closest("section")!;

describe("A1 : pas de fausse répartition", () => {
  it("deux moyennes indépendantes, sans barre partagée", async () => {
    start(inDraft());
    const mine = team(await screen.findByRole("list", { name: "Ton équipe" }));
    const theirs = team(screen.getByRole("list", { name: "Équipe adverse" }));
    expect(await within(mine).findByText(/53,0\s%/)).toBeInTheDocument();
    expect(within(theirs).getByText(/49,0\s%/)).toBeInTheDocument();
    expect(document.querySelector(".sx-bar")).toBeNull();
  });

  it("raison à la place du chiffre seulement du côté sans données", async () => {
    start(inDraft(), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: list().entries.slice(0, 5) })));
    const mine = team(await screen.findByRole("list", { name: "Ton équipe" }));
    const theirs = team(screen.getByRole("list", { name: "Équipe adverse" }));
    expect(await within(mine).findByText(/53,0\s%/)).toBeInTheDocument();
    expect(within(mine).queryByText("dès 3 champions")).toBeNull();
    expect(within(theirs).getByText("dès 3 champions")).toBeInTheDocument();
    expect(theirs).not.toHaveTextContent("%");
  });
});

describe("A2 : liste lente au premier chargement", () => {
  it("le message est dans le bloc concerné, pas sur la barre du haut", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    start(picking(), (b) => b.getTierlist.mockImplementation(never));
    const choice = await screen.findByRole("region", { name: "Ton choix" });
    await act(() => vi.advanceTimersByTimeAsync(10_500));
    expect(within(choice).getByText("C'est plus long que prévu.")).toBeInTheDocument();
    expect(within(choice).getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    expect(document.querySelector(".slow-note")).toBeNull();
  });

  it("la tier list gardée s'affiche sans attendre le serveur", async () => {
    start(picking(), (b) => {
      b.getTierlist.mockImplementation(never);
      Object.assign(b, { peek: (method: string): TierListResponse | undefined => (method === "getTierlist" ? list() : undefined) });
    });
    const pool = await screen.findByRole("list", { name: "Champions à choisir" });
    expect(within(pool).getAllByRole("listitem").length).toBeGreaterThan(0);
  });

  it("ailleurs, la note de lenteur ne couvre pas la barre du haut", () => {
    expect(rule(".slow-note")).toContain("bottom:");
    expect(rule(".slow-note")).not.toMatch(/[\s{;]top:/);
  });
});

describe("A3 : pas de « pas assez de parties » avant les données", () => {
  it("liste en cours : un squelette", async () => {
    start(picking(), (b) => b.getTierlist.mockImplementation(never));
    const counters = await screen.findByRole("region", { name: "Contres" });
    expect(screen.queryByText(/Pas assez de parties/)).toBeNull();
    expect(within(counters).getByRole("status", { name: "Chargement" })).toBeInTheDocument();
  });

  it("serveur injoignable : l'erreur et Réessayer, pas « aucun champion »", async () => {
    const bridge = start(picking(), (b) => b.getTierlist.mockRejectedValue("unreachable"));
    const choice = await screen.findByRole("region", { name: "Ton choix" });
    expect(await within(choice).findByRole("alert")).toHaveTextContent("Serveur de stats injoignable");
    expect(within(choice).queryByText(/Aucun champion/)).toBeNull();
    expect(screen.queryByText(/Pas assez de parties/)).toBeNull();
    bridge.getTierlist.mockResolvedValue(list());
    await userEvent.click(within(choice).getByRole("button", { name: "Réessayer" }));
    expect(await within(choice).findByRole("list", { name: "Champions à choisir" })).toBeInTheDocument();
  });
});

describe("A4 et A5 : haut de la sélection", () => {
  it("la ligne d'explication a sa hauteur réservée", () => {
    expect(rule(".sx-estimate small")).toContain("min-height:");
  });

  it("radar : les noms des côtés sont posés vers l'extérieur", async () => {
    start(inDraft(), (b) => {
      b.getChampionDetails.mockResolvedValue(sampleDetails({ byDuration: [15, 30, 40].map((fromMin) => ({ fromMin, games: 100, winRate: 0.5 })) }));
      b.getChampionAverages.mockResolvedValue({
        championId: 1, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null,
        games: 800, lowData: false, durationS: 1800, kills: 5, deaths: 5, assists: 5,
        csPerMin: 7, goldPerMin: 400, damagePerMin: 700, damageTakenPerMin: 600, visionPerMin: 1,
      });
    });
    await buildTab("Équipes");
    const radar = await screen.findByRole("img", { name: /Profil des équipes/ });
    const label = (text: string) => within(radar).getByText(text);
    expect(label("Dégâts subis")).toHaveAttribute("text-anchor", "end");
    expect(label("Milieu")).toHaveAttribute("text-anchor", "start");
    expect(label("Début")).toHaveAttribute("text-anchor", "middle");
  });
});

describe("A6 : l'import n'est dit qu'une fois", () => {
  const imported = (items: "ok" | "error") => sampleState({ lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items } } });

  it("tout importé : dit une fois, ni bouton ni puces", async () => {
    start(imported("ok"));
    expect(await screen.findAllByText("Tout est importé")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Importer runes, sorts et objets" })).toBeNull();
    expect(document.querySelector(".sx-import .part")).toBeNull();
  });

  it("une partie a échoué : le bouton reste", async () => {
    start(imported("error"));
    expect(await screen.findByRole("button", { name: "Importer runes, sorts et objets" })).toBeInTheDocument();
  });
});

describe("A7 : fragments de la fiche champion", () => {
  it("des icônes, sous les arbres", () => {
    const stats = sampleStats();
    render(<BuildSection stats={stats} catalog={sampleCatalog()} />);
    const group = screen.getByRole("group", { name: "Fragments" });
    expect(within(group).getAllByRole("img")).toHaveLength(9);
    expect(group.querySelectorAll(".cp-rune.on")).toHaveLength(stats.runes.value.shardIds.length);
  });
});

describe("A8 : « Revoir la dernière sélection » garde le rôle", () => {
  it("ouvre la fiche sur la voie de la sélection, pas la plus jouée", async () => {
    start(inDraft({ role: "top" }));
    await screen.findByRole("list", { name: "Ton équipe" });
    expect(JSON.parse(localStorage.getItem("hpl.lastSelection")!)).toMatchObject({ role: "top" });
    cleanup();
    const bridge = start(idle());
    await userEvent.click(await screen.findByRole("button", { name: /Revoir la dernière sélection/ }));
    await vi.waitFor(() => expect(bridge.getChampionStats).toHaveBeenCalledWith(expect.any(Number), "top", "DIAMOND", null));
  });
});

describe("A9 : classement, podium et tableau alignés", () => {
  it("la même largeur, même sans colonnes de parties", async () => {
    start(idle(), (b) => b.getLeaderboard.mockResolvedValue(sampleLadder({ entries: [ladderEntry(4, { mainRole: null, kda: null, topChampions: [] })] })), "ladder");
    await screen.findByRole("table");
    expect(css).not.toContain(".lad-list.bare");
    expect(rule(".page > ol.lad-podium")).not.toContain("353px");
  });
});

describe("A10 : une victoire côté rouge n'est pas rouge", () => {
  it("la bannière suit le résultat, le côté reste écrit", () => {
    const match = sampleMatch(0);
    match.participants = match.participants.map((p) => ({ ...p, win: p.teamId === 200 }));
    render(<MatchDetail open={{ match, puuid: "puuid-me" }} catalog={sampleCatalog()} rank={null} lp={null} onBack={() => {}} onPlayer={() => {}} />);
    expect(screen.getByRole("region", { name: /Victoire.*Équipe rouge/ })).toHaveClass("win");
    expect(screen.getByRole("region", { name: /Défaite.*Équipe bleue/ })).toHaveClass("loss");
    const kills = screen.getByRole("list", { name: "Comparaison des équipes" }).querySelector("li")!.querySelectorAll("strong");
    expect([...kills].map((s) => s.className)).toEqual(["loss", "win"]);
  });
});

const duel = (opponentId: number, winRate: number, step: "tier" | "allRanks") => ({ opponentId, games: 100, winRate, step });
const duels = {
  championId: 103, role: "mid" as const, games: 200, patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND" as const, bracketMax: null,
  matchups: [duel(238, 0.57, "tier"), duel(157, 0.55, "allRanks")],
  best: [duel(238, 0.57, "tier"), duel(157, 0.55, "allRanks")],
  worst: [],
};

describe("A11 : cartes de matchups égales", () => {
  it("l'élargissement d'un duel est lu avec la carte, sans ligne en plus sous elle", () => {
    render(<Matchups name="Ahri" duels={duels} synergies={null} catalog={null} onChampion={() => {}} />);
    const cards = within(screen.getByRole("list", { name: "Bon contre" })).getAllByRole("button");
    expect(cards[1]).toHaveTextContent(/tous rangs/i);
    for (const card of cards) expect(card.querySelector("small.cp-step")).toBeNull();
  });
});

describe("A12 : titre du profil", () => {
  it("« Profil », plus « Joueur »", async () => {
    start(idle(), () => {}, "profile");
    expect(screen.getByRole("heading", { level: 1, name: "Profil" })).toBeInTheDocument();
    cleanup();
    start(idle());
    await openMyProfile();
    expect(await screen.findByRole("heading", { level: 1, name: "Profil" })).toBeInTheDocument();
  });
});

describe("A13 : premier affichage du tableau de bord", () => {
  it("des squelettes à la forme des blocs, un seul message", async () => {
    start(idle(), (b) => b.getHistory.mockImplementation(never), "home");
    await screen.findByText("Calcul des statistiques…");
    expect(screen.getAllByText("Calcul des statistiques…")).toHaveLength(1);
    for (const block of [".hm-skel", ".hm-reel-skel"]) expect(document.querySelector(`${block}.skel`), block).not.toBeNull();
  });
});
