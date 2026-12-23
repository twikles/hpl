import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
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
    const bridge = show(bridgeWith(range(0, 40)));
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
    expect(await line("Combat", "Participation")).not.toHaveTextContent("Moyenne du rang");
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
