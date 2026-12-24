import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, type Mock } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, sampleProfile, sampleState } from "../../fixtures";
import type { MatchScores } from "../../generated/MatchScores";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { PlayerProfile } from "../../generated/PlayerProfile";
import type { RankAverages } from "../../generated/RankAverages";
import { choose, fakeBridge, type FakeBridge } from "../../testing";
import ProfileView, { type ProfileTab } from "../profile/ProfileView";
import { lensMatch } from "./test-matches";

const range = (from: number, to: number, f: (i: number) => MatchSummary = (i) => lensMatch(i)) =>
  Array.from({ length: to - from }, (_, k) => f(from + k));

const averages = (over: Partial<RankAverages> = {}): RankAverages => ({
  championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "EMERALD", bracketMax: "DIAMOND",
  games: 1650, lowData: false, durationS: 1830, kills: 5, deaths: 6, assists: 6, csPerMin: 7, goldPerMin: 400,
  damagePerMin: 700, damageTakenPerMin: 600, visionPerMin: 0.8, ...over,
});

function bridgeWith(matches: MatchSummary[], scores: MatchScores[] = []) {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getHistory.mockImplementation((puuid: string) => Promise.resolve({ puuid, start: 0, matches, hasMore: true, scores, average: null }));
  return bridge;
}

/** Un historique servi par pages, comme le serveur : 10 parties par défaut, `count` sinon. */
function paged(all: MatchSummary[]) {
  const bridge = bridgeWith([]);
  // `testing.ts` type encore la commande sans `count`.
  (bridge.getHistory as Mock).mockImplementation((puuid: string, start: number, _queue: number | null, _expect?: number, count = 10) =>
    Promise.resolve({ puuid, start, matches: all.slice(start, start + count), hasMore: start + count < all.length, scores: [], average: null }),
  );
  return bridge;
}
/** Début et taille de chaque page demandée. */
const pages = (bridge: FakeBridge) => (bridge.getHistory.mock.calls as unknown[][]).map((c) => [c[1], c[4] ?? 10]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

function Host({ profile }: { profile: PlayerProfile }) {
  const [tab, setTab] = useState<ProfileTab>("lens");
  return <ProfileView profile={profile} catalog={sampleCatalog()} source="" own tab={tab} onTab={setTab} onSearch={() => {}} onMatch={() => {}} />;
}

function show(bridge: FakeBridge, profile = sampleProfile()) {
  render(
    <BridgeContext.Provider value={bridge}>
      <Host profile={profile} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

const card = (name: string) => screen.findByRole("region", { name });
/** La ligne d'un chiffre dans une carte. */
const line = async (section: string, label: string) => within(await card(section)).getByText(label, { selector: "dt" }).closest("div")!;
const rankButton = () => screen.findByRole("button", { name: "Mon rang" });
const toRank = async () => userEvent.click(await rankButton());

/** 10 récentes à 2 morts, 10 précédentes à 6. */
const better = () => range(0, 20, (i) => lensMatch(i, { me: { deaths: i < 10 ? 2 : 6, win: i < 10 } }));

describe("Lens : mon évolution", () => {
  it("période, effectif, bilan, et moins de morts est mieux", async () => {
    show(bridgeWith(better()));
    await userEvent.click(await screen.findByRole("button", { name: "10 parties" }));
    const head = await screen.findByTestId("lens-summary");
    expect(head).toHaveTextContent(/10 dernières parties, du 11 déc\. au 20 déc\. : 10 victoires, 0 défaites/);
    expect(head).toHaveTextContent("Comparées aux 10 précédentes");
    const deaths = await line("Survie", "Morts");
    expect(deaths).toHaveTextContent("2,0");
    expect(deaths).toHaveTextContent("10 parties");
    expect(deaths).toHaveTextContent("−4,0 · mieux");
    expect(await line("Combat", "Éliminations")).toHaveTextContent("stable");
  });

  it("à l'ouverture, une page de 20 parties suffit pour comparer", async () => {
    show(bridgeWith(range(0, 20)));
    expect(await screen.findByRole("button", { name: "10 parties" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByTestId("lens-summary")).toHaveTextContent("Comparées aux 10 précédentes");
  });

  it("plus de morts : moins bien", async () => {
    show(bridgeWith(range(0, 20, (i) => lensMatch(i, { me: { deaths: i < 10 ? 9 : 3 } }))));
    await userEvent.click(await screen.findByRole("button", { name: "10 parties" }));
    expect(await line("Survie", "Morts")).toHaveTextContent("+6,0 · moins bien");
  });

  it("4 parties d'un côté : pas d'écart, et c'est dit ; 5 suffisent", async () => {
    show(bridgeWith(range(0, 14)));
    await userEvent.click(await screen.findByRole("button", { name: "10 parties" }));
    expect(await screen.findByText(/Pas d'écart : il faut au moins 5 parties de chaque côté/)).toBeInTheDocument();
    expect(await line("Survie", "Morts")).not.toHaveTextContent(/mieux|moins bien|stable/);
  });

  it("5 précédentes : l'écart revient", async () => {
    show(bridgeWith(range(0, 15)));
    await userEvent.click(await screen.findByRole("button", { name: "10 parties" }));
    expect(await line("Survie", "Morts")).toHaveTextContent("stable");
    expect(screen.queryByText(/Pas d'écart/)).not.toBeInTheDocument();
  });

  it("changer de période ou de mode ne recharge pas l'historique", async () => {
    const bridge = bridgeWith(range(0, 40));
    bridge.getHistory.mockImplementation((puuid: string) => Promise.resolve({ puuid, start: 0, matches: range(0, 40), hasMore: false, scores: [], average: null }));
    show(bridge);
    for (const name of ["10 parties", "30 parties", "20 parties", "Mon rang", "Mon évolution"]) await userEvent.click(await screen.findByRole("button", { name }));
    expect(bridge.getHistory).toHaveBeenCalledTimes(1);
  });

  it("radar : un axe absent n'est pas dessiné à zéro, et les valeurs sont écrites", async () => {
    const matches = range(0, 10);
    const axes = { combat: 60, survival: 70, vision: null, objectives: 40, farm: 55 };
    const scores = matches.map((m) => ({ matchId: m.matchId, players: m.participants.map((p) => ({ puuid: p.puuid, score: 6, points: 60, rank: 3, axes, bestOfTeam: false, badge: null })) }));
    show(bridgeWith(matches, scores));
    const overview = await card("Vue d'ensemble");
    await waitFor(() => expect(overview.querySelector("polygon.now")).not.toBeNull());
    expect(overview.querySelector("polygon.now")!.getAttribute("points")!.trim().split(" ")).toHaveLength(4);
    expect(await line("Vue d'ensemble", "Vision")).toHaveTextContent("—");
    expect(await line("Vue d'ensemble", "Combat")).toHaveTextContent("60");
  });

  it("aucune partie : état vide", async () => {
    show(bridgeWith([]));
    expect(await screen.findByText("Aucune partie chargée pour cette file et cette voie.")).toBeInTheDocument();
  });

  it("historique en échec : Réessayer", async () => {
    const bridge = bridgeWith(range(0, 10));
    bridge.getHistory.mockRejectedValueOnce("unreachable");
    show(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await card("Survie")).toBeInTheDocument();
  });
});

describe("Lens : mon rang", () => {
  it("compare au champion et à la voie les plus joués, dans la tranche du palier solo, un seul appel", async () => {
    const bridge = bridgeWith([...range(0, 8), ...range(8, 11, (i) => lensMatch(i, { me: { championId: 61, championName: "Orianna" } }))]);
    bridge.getChampionAverages.mockResolvedValue(averages());
    show(bridge);
    await toRank();
    const note = await screen.findByText(/Moyenne émeraude–diamant, patch 26\.10 : 1\s650 parties/);
    expect(note).toHaveTextContent("Toi : 8 parties");
    const deaths = await line("Survie", "Morts");
    expect(deaths).toHaveTextContent("Moyenne du rang : 6,0");
    expect(deaths).toHaveTextContent("−2,0 · mieux");
    expect(await line("Vue d'ensemble", "Participation")).not.toHaveTextContent("Moyenne du rang");
    await userEvent.click(screen.getByRole("button", { name: "30 parties" }));
    expect(bridge.getChampionAverages).toHaveBeenCalledTimes(1);
    expect(bridge.getChampionAverages).toHaveBeenCalledWith(103, "mid", "EMERALD", "DIAMOND");
    choose(screen.getByRole("combobox", { name: "Champion et voie" }), "61:mid");
    await waitFor(() => expect(bridge.getChampionAverages).toHaveBeenLastCalledWith(61, "mid", "EMERALD", "DIAMOND"));
    expect(document.body).not.toHaveTextContent(/tu joues comme|MMR/i);
  });

  it("seules les parties solo/duo comptent quand toutes les files sont affichées", async () => {
    const flex = (i: number) => lensMatch(i, { queueId: 440, me: { championId: 61, championName: "Orianna" } });
    const bridge = bridgeWith([...range(0, 6), ...range(6, 14, flex)]);
    bridge.getChampionAverages.mockResolvedValue(averages());
    show(bridge);
    await toRank();
    expect(await screen.findByText(/Toi : 6 parties/)).toBeInTheDocument();
    // Le champion le plus joué en flex ne l'emporte pas.
    expect(screen.getByRole("combobox", { name: "Champion et voie" })).toHaveTextContent("Ahri · Mid (6 parties)");
  });

  it("file non solo : désactivé, avec la raison", async () => {
    const bridge = show(bridgeWith(range(0, 10, (i) => lensMatch(i, { queueId: 440 }))));
    await userEvent.click(await screen.findByRole("button", { name: "Flex" }));
    expect(await rankButton()).toBeDisabled();
    expect(screen.getByText(/La comparaison au rang porte sur la file solo\/duo/)).toBeInTheDocument();
    expect(bridge.getChampionAverages).not.toHaveBeenCalled();
  });

  it("moins de 5 de tes parties : pas d'écart", async () => {
    const bridge = bridgeWith(range(0, 4));
    bridge.getChampionAverages.mockResolvedValue(averages());
    show(bridge);
    await toRank();
    choose(await screen.findByRole("combobox", { name: "Champion et voie" }), "103:mid");
    expect(await screen.findByText(/Pas d'écart : il faut au moins 5 de tes parties/)).toBeInTheDocument();
    expect(await line("Survie", "Morts")).not.toHaveTextContent(/mieux|moins bien|stable/);
  });

  it("non classé : message, aucun appel", async () => {
    const bridge = show(bridgeWith(range(0, 10)), sampleProfile({ solo: null }));
    await toRank();
    expect(await screen.findByText("Pas de rang solo/duo : rien à comparer.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Champion et voie" })).not.toBeInTheDocument();
    expect(bridge.getChampionAverages).not.toHaveBeenCalled();
  });

  it("échantillon trop petit côté rang : message, pas d'écart", async () => {
    const bridge = bridgeWith(range(0, 10));
    bridge.getChampionAverages.mockResolvedValue(averages({ games: 12, lowData: true }));
    show(bridge);
    await toRank();
    expect(await screen.findByText(/Trop peu de parties dans cette tranche \(12\)/)).toBeInTheDocument();
    expect(await line("Survie", "Morts")).not.toHaveTextContent("Moyenne du rang");
  });

  it("moyennes absentes : message", async () => {
    const bridge = show(bridgeWith(range(0, 10)));
    await toRank();
    expect(await screen.findByText("Pas de moyennes pour ce champion à cette voie dans ta tranche.")).toBeInTheDocument();
    expect(bridge.getChampionAverages).toHaveBeenCalledTimes(1);
  });

  it("serveur injoignable : Réessayer redemande", async () => {
    const bridge = bridgeWith(range(0, 10));
    bridge.getChampionAverages.mockRejectedValueOnce("unreachable").mockResolvedValue(averages());
    show(bridge);
    await toRank();
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText(/Moyenne émeraude–diamant/)).toBeInTheDocument();
  });

  it("se choisit au clavier", async () => {
    show(bridgeWith(range(0, 10)));
    const button = await rankButton();
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Lens : charge ce qu'il compare", () => {
  it("40 parties au serveur : 10 contre 10 sans clic, une seule page de 20 en plus", async () => {
    const bridge = show(paged(range(0, 40)));
    expect(await screen.findByText(/Comparées aux 10 précédentes/)).toBeInTheDocument();
    await settle();
    expect(pages(bridge)).toEqual([[0, 10], [10, 20]]);
  });

  it("jamais plus de 60 parties en tout", async () => {
    const bridge = show(paged(range(0, 200, (i) => lensMatch(i, { queueId: i < 2 ? 420 : 440 }))));
    await userEvent.click(await screen.findByRole("button", { name: "Solo" }));
    await waitFor(() => expect(pages(bridge)).toEqual([[0, 10], [10, 20], [30, 20], [50, 10]]));
    for (const name of ["Flex", "Tout", "30 parties", "Solo"]) await userEvent.click(screen.getByRole("button", { name }));
    await settle();
    expect(bridge.getHistory).toHaveBeenCalledTimes(4);
  });

  it("une page qui n'apporte rien n'est pas redemandée en boucle", async () => {
    const bridge = show(bridgeWith(range(0, 8)));
    await screen.findByTestId("lens-summary");
    await settle();
    expect(bridge.getHistory).toHaveBeenCalledTimes(2);
  });

  it("s'arrête à la première erreur ; Réessayer reprend", async () => {
    const bridge = paged(range(0, 40));
    const serve = bridge.getHistory.getMockImplementation()!;
    let fail = true;
    bridge.getHistory.mockImplementation((...args) => (args[1] === 10 && fail ? Promise.reject("unreachable") : serve(...args)));
    show(bridge);
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    await settle();
    expect(bridge.getHistory).toHaveBeenCalledTimes(2);
    fail = false;
    await userEvent.click(retry);
    expect(await screen.findByText(/Comparées aux 10 précédentes/)).toBeInTheDocument();
  });

  it("quitter Lens arrête le chargement", async () => {
    const bridge = paged(range(0, 200));
    const serve = bridge.getHistory.getMockImplementation()!;
    let release = () => {};
    bridge.getHistory.mockImplementation((...args) => (args[1] === 10 ? new Promise((resolve) => (release = () => resolve(serve(...args)))) : serve(...args)));
    function Leaving() {
      const [tab, setTab] = useState<ProfileTab>("lens");
      return (
        <>
          <button type="button" onClick={() => setTab("overview")}>sortir</button>
          <ProfileView profile={sampleProfile()} catalog={sampleCatalog()} source="" own tab={tab} onTab={setTab} onSearch={() => {}} onMatch={() => {}} />
        </>
      );
    }
    render(
      <BridgeContext.Provider value={bridge}>
        <Leaving />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "30 parties" }));
    await waitFor(() => expect(bridge.getHistory).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole("button", { name: "sortir" }));
    release();
    await settle();
    expect(pages(bridge)).toEqual([[0, 10], [10, 20]]);
  });

  it("parties plus anciennes : un bouton, à la place du renvoi vers la vue d'ensemble", async () => {
    // Que de l'ARAM au-delà : Lens s'arrête à 60, le reste se demande.
    const bridge = show(paged([...range(0, 4), ...range(4, 100, (i) => lensMatch(i, { queueId: 450 }))]));
    await waitFor(() => expect(bridge.getHistory).toHaveBeenCalledTimes(4));
    await userEvent.click(await screen.findByRole("button", { name: "Charger plus de parties" }));
    await waitFor(() => expect(pages(bridge).at(-1)).toEqual([60, 20]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Charger plus de parties" })).toHaveAttribute("aria-disabled", "false"));
    expect(document.body).not.toHaveTextContent("dans la vue d'ensemble du profil");
  });

  it("plus rien à charger : pas de bouton", async () => {
    show(paged(range(0, 8)));
    await screen.findByTestId("lens-summary");
    await settle();
    expect(screen.queryByRole("button", { name: "Charger plus de parties" })).not.toBeInTheDocument();
  });
});

describe("Lens : ce qui est montré", () => {
  it("chaque chiffre une seule fois", async () => {
    show(bridgeWith(range(0, 20)));
    await card("Survie");
    for (const label of ["Morts", "KDA", "Participation"]) expect(screen.getAllByText(label, { selector: "dt" })).toHaveLength(1);
  });

  it("« Tout » : la Faille seulement, et c'est écrit ; pas de choix ARAM", async () => {
    show(bridgeWith([...range(0, 10), ...range(10, 14, (i) => lensMatch(i, { queueId: 450 }))]));
    expect(await screen.findByTestId("lens-summary")).toHaveTextContent("10 dernières parties");
    expect(screen.getByText(/parties de la Faille seulement/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "ARAM" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Solo" }));
    expect(screen.queryByText(/parties de la Faille seulement/)).not.toBeInTheDocument();
  });

  it("mon rang : pas de champion choisi d'office sous 5 parties", async () => {
    const bridge = bridgeWith([...range(0, 4), ...range(4, 8, (i) => lensMatch(i, { me: { championId: 61, championName: "Orianna" } }))]);
    bridge.getHistory.mockImplementation((puuid: string) =>
      Promise.resolve({ puuid, start: 0, matches: [...range(0, 4), ...range(4, 8, (i) => lensMatch(i, { me: { championId: 61, championName: "Orianna" } }))], hasMore: false, scores: [], average: null }),
    );
    bridge.getChampionAverages.mockResolvedValue(averages());
    show(bridge);
    await toRank();
    expect(await screen.findByText(/Aucun champion n'a 5 parties solo\/duo ici/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Survie" })).not.toBeInTheDocument();
    expect(bridge.getChampionAverages).not.toHaveBeenCalled();
    choose(screen.getByRole("combobox", { name: "Champion et voie" }), "61:mid");
    await waitFor(() => expect(bridge.getChampionAverages).toHaveBeenCalledWith(61, "mid", "EMERALD", "DIAMOND"));
  });

  it("un écart noyé dans le bruit reste neutre : ni mieux ni moins bien", async () => {
    // Morts : 5 de moyenne contre 6, d'une partie à l'autre de 2 à 9.
    show(bridgeWith(range(0, 20, (i) => lensMatch(i, { me: { deaths: (i < 10 ? 2 : 3) + (i % 2) * 6 } }))));
    const deaths = await line("Survie", "Morts");
    expect(deaths).toHaveTextContent("variation habituelle");
    expect(deaths).not.toHaveTextContent("−1,0");
    expect(deaths.querySelector(".good, .bad")).toBeNull();
  });

  it("une phrase en tête : le plus net progrès et le plus net recul", async () => {
    show(bridgeWith(range(0, 20, (i) => lensMatch(i, { me: i < 10 ? { cs: 300, gold: 9000 } : { cs: 150, gold: 12000 } }))));
    const verdict = await screen.findByTestId("lens-verdict");
    expect(verdict).toHaveTextContent("Plus net progrès : Sbires par minute (10,0 contre 5,0).");
    expect(verdict).toHaveTextContent("Plus net recul : Or par minute (300 contre 400).");
  });

  it("rien de net : la phrase le dit", async () => {
    show(bridgeWith(range(0, 20)));
    expect(await screen.findByTestId("lens-verdict")).toHaveTextContent("Rien ne sort du lot sur 10 parties.");
  });

  it("face au rang : point le plus fort et le plus faible", async () => {
    // Au niveau de la moyenne partout, sauf les morts (mieux) et les éliminations (moins).
    const level = { cs: 210, gold: 12_000, damage: 21_000, damageTaken: 18_000, visionScore: 24 };
    const bridge = bridgeWith(range(0, 10, (i) => lensMatch(i, { me: level })));
    bridge.getChampionAverages.mockResolvedValue(averages({ deaths: 6, kills: 9, assists: 6 }));
    show(bridge);
    await toRank();
    const verdict = await screen.findByTestId("lens-verdict");
    expect(verdict).toHaveTextContent(/Point le plus fort face au rang : .+\(.+ contre .+\)\./);
    expect(verdict).toHaveTextContent("Point le plus faible : Éliminations (6,0 contre 9,0).");
  });

  it("trop peu de parties : pas de phrase", async () => {
    show(bridgeWith(range(0, 9)));
    await screen.findByTestId("lens-summary");
    expect(screen.queryByTestId("lens-verdict")).not.toBeInTheDocument();
  });
});
