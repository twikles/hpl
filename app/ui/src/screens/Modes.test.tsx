import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleModeChampion, sampleModeTierList, sampleState } from "../fixtures";
import type { GameMode } from "../generated/GameMode";
import type { Role } from "../generated/Role";
import { fakeBridge, type FakeBridge } from "../testing";

const names = sampleCatalog().championNames;
const SAMPLE = /joueurs explorés par HPL, dont la moitié sont Diamant ou plus/;
const ITEMS = /des objets propres à l'ARAM peuvent manquer.*ordre d'achat est inconnu/;
/** Trois champions connus du catalogue d'exemple, dans l'ordre du serveur. */
const [A, B, C] = Object.keys(names).map(Number) as [number, number, number];
const champions = sampleModeTierList().champions.map((c, i) => ({ ...c, championId: [A, B, C][i]! }));
const mk = () => {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getModeTierList.mockImplementation((mode: GameMode, role: string | null) =>
    Promise.resolve(sampleModeTierList({ mode, champions, role: role as Role | null, matches: mode === "aram" ? 4200 : 900 })),
  );
  bridge.getModeChampion.mockResolvedValue(sampleModeChampion({ championId: A }));
  return bridge;
};
async function tierlist(bridge: FakeBridge, tab?: string) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
  await screen.findByRole("table");
  if (tab) await userEvent.click(screen.getByRole("tab", { name: tab }));
}
const lines = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);
const aramTable = () => screen.findByRole("table", { name: "Tier list ARAM" });

describe("Tier list ARAM et Flex", () => {
  it("ARAM : parties et date de début, échantillon, pentas, sans voie ni rang", async () => {
    const bridge = mk();
    await tierlist(bridge, "ARAM");
    const table = await aramTable();
    expect(bridge.getModeTierList).toHaveBeenLastCalledWith("aram", null);
    expect(screen.getByText(/4\s200 parties collectées depuis le 14 mai/)).toBeInTheDocument();
    expect(screen.getByLabelText(SAMPLE)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Voie" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Rang/ })).not.toBeInTheDocument();
    expect(lines(table)).toHaveLength(3);
    expect(lines(table)[0]).toHaveTextContent(/53,9\s%.*410 parties.*9,8\s%.*6/);
  });

  it("ordre du serveur, tri par victoires au clic, recherche", async () => {
    await tierlist(mk(), "ARAM");
    const table = await aramTable();
    const first = () => lines(table)[0]!.textContent;
    expect(first()).toContain(names[A]!);
    await userEvent.click(within(table).getByRole("button", { name: /Victoires/ }));
    await userEvent.click(within(table).getByRole("button", { name: /Victoires/ }));
    expect(first()).toContain(names[C]!);
    await userEvent.type(screen.getByRole("combobox", { name: "Champion" }), "zzz");
    expect(screen.getByText("Aucun champion ne correspond à ces filtres.")).toBeInTheDocument();
  });

  it("Flex : voie, sans rang, ses propres parties ; les files ne se mélangent pas", async () => {
    const bridge = mk();
    await tierlist(bridge, "ARAM");
    await aramTable();
    bridge.getModeTierList.mockImplementation(() => new Promise(() => undefined));
    await userEvent.click(screen.getByRole("tab", { name: "Flex" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(/4\s200 parties/)).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Voie" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Rang/ })).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("group", { name: "Voie" })).getByRole("button", { name: "Mid" }));
    expect(bridge.getModeTierList).toHaveBeenLastCalledWith("flex", "mid");
  });

  it("changement de voie : l'ancienne réponse reste grisée, et l'ARAM n'a jamais de voie", async () => {
    const bridge = mk();
    await tierlist(bridge, "Flex");
    await screen.findByRole("table", { name: "Tier list Flex" });
    bridge.getModeTierList.mockImplementation(() => new Promise(() => undefined));
    await userEvent.click(within(screen.getByRole("group", { name: "Voie" })).getByRole("button", { name: "Mid" }));
    // Toujours nommée d'après la réponse affichée, et marquée occupée.
    expect(screen.getByRole("table", { name: "Tier list Flex" }).closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
    await userEvent.click(screen.getByRole("tab", { name: "ARAM" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(bridge.getModeTierList).toHaveBeenLastCalledWith("aram", null);
  });

  it("aucune partie : collecte en cours ; sous le seuil : le nombre de parties", async () => {
    const bridge = mk();
    bridge.getModeTierList.mockImplementation((mode: GameMode) =>
      Promise.resolve(sampleModeTierList({ mode, matches: mode === "aram" ? 0 : 57, sinceMs: null, champions: [] })),
    );
    await tierlist(bridge, "ARAM");
    expect(await screen.findByText("ARAM : collecte en cours, aucune partie pour ce patch.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Flex" }));
    expect(await screen.findByText("Flex : collecte en cours, 57 parties. Aucun champion n'en a encore 100.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("voie choisie sous le seuil : parle de la voie, sans lui prêter le total de la file", async () => {
    const bridge = mk();
    bridge.getModeTierList.mockImplementation((mode: GameMode, role: string | null) =>
      Promise.resolve(sampleModeTierList({ mode, role: role as Role | null, matches: 900, champions: [] })),
    );
    await tierlist(bridge, "Flex");
    await userEvent.click(within(screen.getByRole("group", { name: "Voie" })).getByRole("button", { name: "Mid" }));
    const said = await screen.findByText("Flex Mid : collecte en cours. Aucun champion n'a encore 100 parties à cette voie.");
    expect(said).not.toHaveTextContent("900");
    expect(screen.getByText(/^Toute la file : 900 parties collectées/)).toBeInTheDocument();
  });

  it("serveur ancien ; injoignable : Réessayer", async () => {
    const bridge = mk();
    bridge.getModeTierList.mockRejectedValueOnce("unreachable").mockRejectedValue("not_found");
    await tierlist(bridge, "ARAM");
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText(/Ce serveur ne propose pas encore l'ARAM ni la Flex/)).toBeInTheDocument();
  });
});

describe("Page champion : ARAM", () => {
  const open = async (bridge: FakeBridge) => {
    await tierlist(bridge, "ARAM");
    await userEvent.click(within(await aramTable()).getByRole("button", { name: `Ouvrir la page de ${names[A]}` }));
    return screen.findByRole("region", { name: "ARAM" });
  };

  it("depuis la liste ARAM : chiffres, choix finaux, rien du classé, pas d'import", async () => {
    const bridge = mk();
    const box = await open(bridge);
    expect(bridge.getModeChampion).toHaveBeenCalledWith("aram", A, null);
    expect(await within(box).findByLabelText(SAMPLE)).toBeInTheDocument();
    expect(within(box).getByLabelText(ITEMS)).toBeInTheDocument();
    expect(box).toHaveTextContent(/4\s200 parties collectées depuis le 14 mai/);
    for (const title of ["Objets finaux", "Rune clé", "Sorts d'invocateur"]) expect(within(box).getByRole("heading", { name: title })).toBeInTheDocument();
    expect(box).toHaveTextContent(/56,5\s%.*260 parties/);
    expect(screen.getByRole("button", { name: "ARAM" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("region", { name: "Meilleurs joueurs" })).not.toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveTextContent(/classées solo/);
    expect(screen.queryByRole("button", { name: /Importer/ })).not.toBeInTheDocument();
  });

  it("Classé puis ARAM, et retour arrière vers l'onglet ARAM", async () => {
    await open(mk());
    await userEvent.click(screen.getByRole("button", { name: "Classé" }));
    expect(screen.queryByRole("region", { name: "ARAM" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "ARAM" }));
    expect(await screen.findByRole("region", { name: "ARAM" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(await aramTable()).toBeInTheDocument();
  });

  it("le même champion ouvert depuis la recherche revient au Classé", async () => {
    await open(mk());
    await userEvent.click(screen.getByRole("button", { name: "Retour à la tier list" }));
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.keyboard(`${names[A]}`);
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "Classé" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("region", { name: "ARAM" })).not.toBeInTheDocument();
  });

  it("depuis le classé : la page s'ouvre sur Classé", async () => {
    const bridge = mk();
    await tierlist(bridge);
    await userEvent.click((await screen.findAllByRole("button", { name: `Ouvrir la page de ${names[103]}` }))[0]!);
    expect(await screen.findByRole("button", { name: "Classé" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("region", { name: "ARAM" })).not.toBeInTheDocument();
    expect(bridge.getModeChampion).not.toHaveBeenCalled();
  });

  it("aucune partie, champion absent, peu de parties, serveur ancien", async () => {
    const empty = { games: 0, wins: 0, presence: 0, pentas: 0, finalItems: [], keystones: [], spells: [] };
    const bridge = mk();
    bridge.getModeChampion.mockResolvedValue(sampleModeChampion({ ...empty, matches: 0, sinceMs: null }));
    const box = await open(bridge);
    expect(await within(box).findByText("ARAM : collecte en cours, aucune partie pour ce patch.")).toBeInTheDocument();
    expect(box).not.toHaveTextContent("%");
  });

  it("peu de parties : le dit, et la liste sans choix le dit aussi", async () => {
    const bridge = mk();
    bridge.getModeChampion.mockResolvedValue(sampleModeChampion({ games: 12, wins: 6, lowData: true, finalItems: [], keystones: [], spells: [] }));
    const box = await open(bridge);
    expect(await within(box).findByText("Collecte en cours, 12 parties : sous les 100, à lire avec prudence.")).toBeInTheDocument();
    expect(within(box).getAllByText("Aucun choix n'atteint 30 parties.")).toHaveLength(3);
  });

  it("serveur ancien", async () => {
    const bridge = mk();
    bridge.getModeChampion.mockRejectedValue("not_found");
    const box = await open(bridge);
    expect(await within(box).findByText(/Ce serveur ne propose pas encore l'ARAM ni la Flex/)).toBeInTheDocument();
  });
});
