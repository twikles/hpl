import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import ModeStats from "../components/champion/ModeStats";
import { sampleCatalog, sampleModeChampion, sampleState } from "../fixtures";
import { fakeBridge, type FakeBridge } from "../testing";

const A = Number(Object.keys(sampleCatalog().championNames)[0]);
const SAMPLE = /joueurs explorés par HPL, dont la moitié sont Diamant ou plus/;
const ITEMS = /des objets propres à l'ARAM peuvent manquer.*ordre d'achat est inconnu/;
const mk = () => {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getModeChampion.mockResolvedValue(sampleModeChampion({ championId: A }));
  return bridge;
};
const open = (bridge: FakeBridge) => {
  render(
    <BridgeContext.Provider value={bridge}>
      <ModeStats championId={A} catalog={sampleCatalog()} />
    </BridgeContext.Provider>,
  );
  return screen.getByRole("region", { name: "ARAM" });
};

/* La tier list n'a plus d'onglet de mode : le bloc ARAM de la fiche se teste seul. */
describe("Fiche champion : bloc ARAM", () => {
  it("chiffres, choix finaux et réserves sur l'échantillon", async () => {
    const bridge = mk();
    const box = open(bridge);
    expect(await within(box).findByLabelText(SAMPLE)).toBeInTheDocument();
    expect(bridge.getModeChampion).toHaveBeenCalledWith("aram", A, null);
    expect(within(box).getByLabelText(ITEMS)).toBeInTheDocument();
    expect(box).toHaveTextContent(/4\s200 parties collectées depuis le 14 mai/);
    for (const title of ["Objets finaux", "Rune clé", "Sorts d'invocateur"]) expect(within(box).getByRole("heading", { name: title })).toBeInTheDocument();
    expect(box).toHaveTextContent(/56,5\s%.*260 parties/);
  });

  it("aucune partie : collecte en cours, aucun pourcentage", async () => {
    const empty = { games: 0, wins: 0, presence: 0, pentas: 0, finalItems: [], keystones: [], spells: [] };
    const bridge = mk();
    bridge.getModeChampion.mockResolvedValue(sampleModeChampion({ ...empty, matches: 0, sinceMs: null }));
    const box = open(bridge);
    expect(await within(box).findByText("ARAM : collecte en cours, aucune partie pour ce patch.")).toBeInTheDocument();
    expect(box).not.toHaveTextContent("%");
  });

  it("peu de parties : le dit, et la liste sans choix le dit aussi", async () => {
    const bridge = mk();
    bridge.getModeChampion.mockResolvedValue(sampleModeChampion({ games: 12, wins: 6, lowData: true, finalItems: [], keystones: [], spells: [] }));
    const box = open(bridge);
    expect(await within(box).findByText("Collecte en cours, 12 parties : sous les 100, à lire avec prudence.")).toBeInTheDocument();
    expect(within(box).getAllByText("Aucun choix n'atteint 30 parties.")).toHaveLength(3);
  });

  it("serveur ancien", async () => {
    const bridge = mk();
    bridge.getModeChampion.mockRejectedValue("not_found");
    const box = open(bridge);
    expect(await within(box).findByText(/Ce serveur ne propose pas encore l'ARAM ni la Flex/)).toBeInTheDocument();
  });
});
