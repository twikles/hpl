import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import type { TierListResponse } from "../generated/TierListResponse";
import { sampleDuo, sampleState, sampleTierlist } from "../fixtures";
import { fakeBridge, type FakeBridge, choose } from "../testing";

const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
  return screen.findByRole("table");
}

const names = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("rowheader")[0]!.textContent ?? "");

describe("Tier list", () => {
  it("demande toutes les voies une fois et affiche voie + % de jeu sur la voie", async () => {
    const bridge = mk();
    const table = await open(bridge);
    expect(bridge.getTierlist).toHaveBeenCalledWith(null, "DIAMOND", null, null);
    const rows = names(table);
    expect(rows).toHaveLength(4);
    // 103 : 900 parties mid + 100 support -> 90 % / 10 % (colonne Voie).
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("90,0");
    expect(rows[1]).toContain("Orianna");
  });

  it("filtre par voie sans nouvel appel", async () => {
    const bridge = mk();
    const table = await open(bridge);
    await userEvent.click(screen.getByRole("button", { name: "Support" }));
    expect(names(table)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Support" })).toHaveAttribute("aria-pressed", "true");
    expect(bridge.getTierlist).toHaveBeenCalledTimes(1);
  });

  it("recherche sans tenir compte des accents ni de la casse", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist());
    const table = await open(bridge);
    const first = names(table)[0]!;
    const fragment = first.slice(0, 3).toUpperCase();
    await userEvent.type(screen.getByPlaceholderText("Rechercher un champion"), fragment);
    expect(names(screen.getByRole("table")).length).toBeGreaterThan(0);
    await userEvent.clear(screen.getByPlaceholderText("Rechercher un champion"));
    await userEvent.type(screen.getByPlaceholderText("Rechercher un champion"), "zzzz");
    expect(screen.getByText("Aucun champion ne correspond à ces filtres.")).toBeInTheDocument();
  });

  it("trie par colonne, puis inverse au second clic", async () => {
    const bridge = mk();
    const table = await open(bridge);
    await userEvent.click(within(table).getByRole("button", { name: /Victoires/ }));
    const desc = names(screen.getByRole("table"));
    expect(screen.getByRole("columnheader", { name: /Victoires/ })).toHaveAttribute("aria-sort", "descending");
    await userEvent.click(within(screen.getByRole("table")).getByRole("button", { name: /Victoires/ }));
    expect(names(screen.getByRole("table"))).toEqual([...desc].reverse());
  });

  it("montre l'écart au patch précédent seulement s'il existe", async () => {
    const bridge = mk();
    await open(bridge);
    expect(screen.getAllByText(/pt$/).length).toBeGreaterThan(0);
    bridge.getTierlist.mockResolvedValue(
      sampleTierlist({
        previousPatch: null,
        entries: sampleTierlist().entries.map((e) => ({ ...e, winRateDelta: 0.02 })),
      }),
    );
    choose(screen.getByLabelText("Tranche"), "GOLD");
    await screen.findByText(/Pas de patch précédent/);
    expect(screen.queryByText(/pt$/)).not.toBeInTheDocument();
  });

  it("change de tranche et de patch en relançant la requête", async () => {
    const bridge = mk();
    await open(bridge);
    choose(screen.getByLabelText("Tranche"), "GOLD");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "GOLD", null, null);
    choose(screen.getByLabelText("Patch"), "26.9");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "GOLD", null, "26.9");
  });

  it("Hors-méta : relance la requête et marque les champions peu joués", async () => {
    const bridge = mk();
    await open(bridge);
    const base = sampleTierlist().entries;
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: [...base, { ...base[0]!, championId: 266, games: 12, offMeta: true }] }));
    await userEvent.click(screen.getByRole("switch", { name: "Hors-méta" }));
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, null, true);
    expect(await screen.findByText("Hors-méta", { selector: ".sr-only" })).toBeInTheDocument();
  });

  it("colonnes de la référence : rang, champion, voie, tier, winrate, pickrate, parties", async () => {
    const table = await open(mk());
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent!.replace(/[▲▼?]/g, "").trim());
    expect(heads).toEqual(["Rang", "Champion", "Voie", "Tier", "Victoires", "Jeu", "Parties"]);
  });

  it("un clic sur la ligne ouvre la page du champion", async () => {
    const table = await open(mk());
    await userEvent.click(within(table).getAllByRole("row")[1]!.querySelector("td")!);
    expect(await screen.findByRole("main", { name: "Ahri" })).toBeInTheDocument();
  });

  it("onglet Duo : paires des deux rôles, synergie signée, parties", async () => {
    const bridge = mk();
    bridge.getDuo.mockResolvedValue(sampleDuo());
    await open(bridge);
    await userEvent.click(screen.getByRole("tab", { name: "Duo" }));
    expect(bridge.getDuo).toHaveBeenLastCalledWith("mid", "jungle", "DIAMOND", null, null);
    const table = await screen.findByRole("table", { name: "Paires de champions" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Ahri");
    expect(rows[0]).toHaveTextContent(/\+3,4 pt/);
    expect(rows[0]).toHaveTextContent(/56,1\s%/);
    choose(screen.getByLabelText("Second rôle"), "support");
    expect(bridge.getDuo).toHaveBeenLastCalledWith("mid", "support", "DIAMOND", null, null);
  });

  it("onglet Duo sur un serveur sans la route : message", async () => {
    await open(mk());
    await userEvent.click(screen.getByRole("tab", { name: "Duo" }));
    expect(await screen.findByText(/Pas encore de paires/)).toBeInTheDocument();
  });

  it("écart nul : rien d'affiché (ni hausse ni baisse)", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(
      sampleTierlist({ entries: sampleTierlist().entries.map((e) => ({ ...e, winRateDelta: 0 })) }),
    );
    await open(bridge);
    expect(screen.queryByText(/pt$/)).not.toBeInTheDocument();
  });

  it("réponse tardive d'une ancienne tranche ignorée", async () => {
    const bridge = mk();
    await open(bridge);
    let late!: (r: TierListResponse) => void;
    bridge.getTierlist.mockImplementationOnce(() => new Promise<TierListResponse>((r) => (late = r)));
    choose(screen.getByLabelText("Tranche"), "GOLD");
    bridge.getTierlist.mockResolvedValueOnce(sampleTierlist({ matches: 1111, bracket: "SILVER" }));
    choose(screen.getByLabelText("Tranche"), "SILVER");
    expect(await screen.findByText(/1\s?111 parties/)).toBeInTheDocument();
    late(sampleTierlist({ matches: 2222, bracket: "GOLD" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/2\s?222 parties/)).not.toBeInTheDocument();
  });

  it("base peu remplie : message explicite", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ matches: 400 }));
    await open(bridge);
    expect(screen.getByText(/encore 600 parties à analyser/)).toBeInTheDocument();
  });

  it("aucune entrée : état vide", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: [], matches: 0 }));
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
    expect(await screen.findByText(/Pas encore assez de parties/)).toBeInTheDocument();
  });

  it("serveur injoignable : alerte et nouvel essai", async () => {
    const bridge = mk();
    bridge.getTierlist.mockRejectedValueOnce("unreachable");
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Serveur injoignable");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("la carte Méta de l'Accueil ouvre la tier list", async () => {
    const bridge = mk();
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("list", { name: "Statistiques récentes" });
    await userEvent.click(screen.getByRole("button", { name: "Patch et rotation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Voir la tier list" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });
});

describe("tier list ouverte directement", () => {
  it("demande le catalogue : des noms, pas des identifiants", async () => {
    render(
      <BridgeContext.Provider value={mk()}>
        <App initialTab="tierlist" />
      </BridgeContext.Provider>,
    );
    expect((await screen.findAllByRole("button", { name: "Ouvrir la page de Ahri" })).length).toBeGreaterThan(0);
  });
});

describe("note sous le tableau", () => {
  it("la note du bas nomme la tranche des chiffres servis, même sans réglage connu", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, bracket: undefined }));
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ bracket: "GOLD", bracketMax: null, previousPatch: null }));
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="tierlist" />
      </BridgeContext.Provider>,
    );
    const foot = await screen.findByText(/parties analysées/);
    expect(foot.textContent).toMatch(/dans la tranche or\+\. Pas de patch précédent/);
  });

  it("nomme la tranche et termine sa phrase avant la suivante", async () => {
    await open(mk());
    const foot = await screen.findByText(/parties analysées/);
    expect(foot.textContent).toMatch(/^Patch [\d.]+ · [\d\s\u202f\u00a0]+ parties analysées dans la tranche [^.]+\./);
  });
});

describe("Tier list : hauteur des filtres collés", () => {
  it("donne au tableau la hauteur mesurée de la barre, pour coller l'en-tête dessous", async () => {
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(72);
    await open(mk());
    expect(screen.getByRole("main").style.getPropertyValue("--tl-bar-h")).toBe("72px");
    height.mockRestore();
  });
});
