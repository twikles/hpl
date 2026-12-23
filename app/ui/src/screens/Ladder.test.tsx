import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { ladderEntry, sampleLadder, sampleState } from "../fixtures";
import type { LadderResponse } from "../generated/LadderResponse";
import { fakeBridge, type FakeBridge } from "../testing";

const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Classements/ }));
}

const long = (over: Partial<LadderResponse> = {}) =>
  sampleLadder({ entries: Array.from({ length: 120 }, (_, i) => ladderEntry(i + 4)), total: 123, ...over });

describe("Classements", () => {
  it("podium des 3 premiers puis liste par pages de 50, numérotées", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(long());
    await open(bridge);
    const podium = await screen.findByRole("list", { name: "Podium" });
    expect(within(podium).getAllByRole("listitem")).toHaveLength(3);
    expect(bridge.getLeaderboard).toHaveBeenCalledWith("solo", null, null);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(1 + 50);
    expect(screen.getByText("Page 1 sur 3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(1 + 20);
    expect(screen.getByRole("button", { name: "Page 3" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Suivant" })).toBeDisabled();
  });

  it("région affichée ; KDA, voie et champions seulement pour les joueurs qui en ont", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("table");
    expect(screen.getByText("Région")).toBeInTheDocument();
    expect(screen.getAllByText("EUW").length).toBeGreaterThan(0);
    expect(screen.queryByRole("columnheader", { name: "KDA" })).not.toBeInTheDocument();
    bridge.getLeaderboard.mockResolvedValue(
      sampleLadder({ entries: [ladderEntry(4, { kda: 3.25, mainRole: "mid", topChampions: [103] }), ladderEntry(5)] }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    expect(await screen.findByRole("columnheader", { name: "KDA" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Voie" })).toBeInTheDocument();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("3,25");
    expect(rows[2]).toHaveTextContent("—");
    // Connaître la voie de quelques joueurs ne permet pas de filtrer.
    expect(screen.queryByRole("group", { name: "Voie" })).not.toBeInTheDocument();
  });

  it("onglet Flex : nouvelle requête, retour page 1", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("table");
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    await screen.findByRole("table");
    expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("flex", null, null);
  });

  it("colonnes et filtre de voie masqués tant que le serveur ne connaît pas la voie", async () => {
    await open(mk());
    await screen.findByRole("table");
    expect(screen.queryByRole("columnheader", { name: "Voie" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Voie" })).not.toBeInTheDocument();
  });

  it("voie disponible : colonne et filtre apparaissent", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(
      sampleLadder({ roleFilterAvailable: true, entries: [ladderEntry(4, { mainRole: "mid" })] }),
    );
    await open(bridge);
    expect(await screen.findByRole("columnheader", { name: "Voie" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mid" }));
    expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("solo", "mid", null);
  });

  it("nom pas encore résolu : affiché sans bloquer, sans lien", async () => {
    await open(mk());
    await screen.findByRole("table");
    expect(screen.getByText("Nom en cours de résolution")).toBeInTheDocument();
  });

  it("clic sur un joueur : écran Joueur avec ce Riot ID", async () => {
    const bridge = mk();
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir le profil de Joueur1#EUW" }));
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Joueur1", "EUW");
  });

  it("classement vide : message explicite", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ podium: [], entries: [], total: 0 } as Partial<LadderResponse>));
    await open(bridge);
    expect(await screen.findByText(/pas encore chargé/)).toBeInTheDocument();
  });

  it("serveur injoignable : alerte et nouvel essai", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockRejectedValueOnce("unreachable");
    await open(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("podium dans l'ordre 1-2-3 pour les lecteurs d'écran", async () => {
    await open(mk());
    const items = within(await screen.findByRole("list", { name: "Podium" })).getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("value"))).toEqual(["1", "2", "3"]);
  });

  it("changer de file ou de voie ramène à la page 1", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(long({ roleFilterAvailable: true }));
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Suivant" }));
    expect(screen.getByText("Page 2 sur 3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mid" }));
    expect(await screen.findByText("Page 1 sur 3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Suivant" }));
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    expect(await screen.findByText("Page 1 sur 3")).toBeInTheDocument();
  });

  it("voie choisie puis serveur sans voie : le filtre retombe sur « toutes »", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValueOnce(sampleLadder({ roleFilterAvailable: true }));
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Mid" }));
    await vi.waitFor(() => expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("solo", null, null));
  });

  it("réponse tardive d'une ancienne file ignorée", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("table");
    let late!: (r: LadderResponse) => void;
    bridge.getLeaderboard.mockImplementationOnce(() => new Promise<LadderResponse>((r) => (late = r)));
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    bridge.getLeaderboard.mockResolvedValueOnce(sampleLadder({ queue: "solo", total: 111 }));
    await userEvent.click(screen.getByRole("button", { name: "Solo/duo" }));
    expect(await screen.findByText(/111 joueurs/)).toBeInTheDocument();
    late(sampleLadder({ queue: "flex", total: 222 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/222 joueurs/)).not.toBeInTheDocument();
  });
});

describe("Classements : ligne d'un joueur", () => {
  it("montre la région, une vignette, puis le nom et le tag sur deux lignes", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ entries: [ladderEntry(4, { gameName: "Lavande", tagLine: "EUW", profileIconId: null })] }));
    await open(bridge);
    const row = within(await screen.findByRole("table")).getAllByRole("row")[1]!;
    expect(row.querySelector(".lad-zone")).toHaveTextContent("EUW");
    expect(row.querySelector(".lad-avatar")).toHaveTextContent("L");
    expect(row.querySelector(".lad-player strong")).toHaveTextContent("Lavande");
    expect(row.querySelector(".lad-player small")).toHaveTextContent("#EUW");
  });
});

describe("Classements : avatars et vide entre les colonnes", () => {
  it("montre l'icône de profil d'une ligne quand le serveur la donne", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ entries: [ladderEntry(4, { profileIconId: 29 })] }));
    await open(bridge);
    const table = await screen.findByRole("table");
    await vi.waitFor(() => expect(table.querySelector(".lad-avatar img")?.getAttribute("src")).toContain("/profileicon/29.png"));
  });

  it("resserre le tableau quand aucune colonne de parties n'est connue", async () => {
    const bridge = mk();
    const bare = ladderEntry(4, { mainRole: null, kda: null, topChampions: [] });
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ entries: [bare] }));
    await open(bridge);
    expect((await screen.findByRole("table")).closest(".lad-list")).toHaveClass("bare");
  });
});

describe("Classements : région, joueurs pros, voies connues", () => {
  const table = () => screen.getByRole("table");

  it("choisit la Corée, et n'ouvre pas un profil d'une autre région que celle des réglages", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder());
    await open(bridge);
    await screen.findByRole("table");
    const regions = screen.getByRole("group", { name: "Région" });
    expect(within(regions).getByRole("button", { name: /EUW/ })).toHaveAttribute("aria-pressed", "true");
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ region: "kr" }));
    await userEvent.click(within(regions).getByRole("button", { name: /Corée/ }));
    expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("solo", null, "kr");
    expect(await screen.findByText(/change la région dans les réglages/)).toBeInTheDocument();
    expect(within(table()).queryByRole("button", { name: /Ouvrir/ })).toBeNull();
  });

  it("la bascule Pro n'apparaît que s'il y a des pros, et les signale", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder());
    await open(bridge);
    await screen.findByRole("table");
    expect(screen.queryByRole("switch", { name: "Pro" })).toBeNull();
    cleanup();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ proAvailable: true, entries: [ladderEntry(4, { pro: true })] }));
    await open(bridge);
    const toggle = await screen.findByRole("switch", { name: "Pro" });
    expect(within(table()).getByText("Pro")).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(bridge.getLeaderboard).toHaveBeenLastCalledWith("solo", null, null, true);
  });

  it("un filtre sans résultat le dit et garde les commandes ; la couverture des voies est annoncée", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ roleFilterAvailable: true, roleKnown: 12, proAvailable: true }));
    await open(bridge);
    await screen.findByRole("table");
    bridge.getLeaderboard.mockResolvedValue(
      sampleLadder({ roleFilterAvailable: true, roleKnown: 12, proAvailable: true, podium: [], entries: [], matched: 0 }),
    );
    await userEvent.click(screen.getByRole("switch", { name: "Pro" }));
    expect(await screen.findByText("Aucun joueur ne correspond à ces filtres.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Pro" })).toBeChecked();
    expect(screen.getByText(/Voie connue pour 12 joueurs/)).toBeInTheDocument();
  });
});
