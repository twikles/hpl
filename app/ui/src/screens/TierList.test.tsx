import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import type { TierListResponse } from "../generated/TierListResponse";
import { sampleDuo, sampleState, sampleTierlist } from "../fixtures";
import { fakeBridge, type FakeBridge, choose, withTierTable } from "../testing";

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

withTierTable();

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
    expect(screen.getByText("Aucun champion.")).toBeInTheDocument();
  });

  it("trie par colonne, puis inverse au second clic", async () => {
    const bridge = mk();
    const table = await open(bridge);
    await userEvent.click(within(table).getByRole("button", { name: /Winrate/ }));
    const desc = names(screen.getByRole("table"));
    expect(screen.getByRole("columnheader", { name: /Winrate/ })).toHaveAttribute("aria-sort", "descending");
    await userEvent.click(within(screen.getByRole("table")).getByRole("button", { name: /Winrate/ }));
    expect(names(screen.getByRole("table"))).toEqual([...desc].reverse());
  });

  it("montre l'écart au patch précédent seulement s'il existe", async () => {
    const bridge = mk();
    await open(bridge);
    expect(document.querySelectorAll(".tl-delta").length).toBeGreaterThan(0);
    bridge.getTierlist.mockResolvedValue(
      sampleTierlist({
        previousPatch: null,
        entries: sampleTierlist().entries.map((e) => ({ ...e, winRateDelta: 0.02 })),
      }),
    );
    choose(screen.getByLabelText("Tranche"), "GOLD");
    await waitFor(() => expect(document.querySelector(".tl-delta")).toBeNull());
    expect(document.querySelector(".tl-delta")).toBeNull();
  });

  it("change de tranche et de patch en relançant la requête", async () => {
    const bridge = mk();
    await open(bridge);
    choose(screen.getByLabelText("Tranche"), "GOLD");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "GOLD", null, null);
    choose(screen.getByLabelText("Patch"), "26.9");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "GOLD", null, "26.9");
  });

  it("pendant le repli sur le patch précédent, le nouveau patch reste choisissable", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ patch: "26.9", previousPatch: null, latestPatch: "26.10" }));
    await open(bridge);
    expect(screen.getByLabelText("Patch")).toHaveTextContent("26.9");
    choose(screen.getByLabelText("Patch"), "26.10");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, "26.10");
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
    expect(heads).toEqual(["Rang", "Champion", "Voie", "Tier", "Winrate", "Pickrate", "Parties"]);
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
    expect(await screen.findByText(/Pas assez de parties/)).toBeInTheDocument();
  });

  it("écart nul : rien d'affiché (ni hausse ni baisse)", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(
      sampleTierlist({ entries: sampleTierlist().entries.map((e) => ({ ...e, winRateDelta: 0 })) }),
    );
    await open(bridge);
    expect(document.querySelector(".tl-delta")).toBeNull();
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

  it("aucune entrée : état vide", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: [], matches: 0 }));
    render(
      <BridgeContext.Provider value={bridge}>
        <App />
      </BridgeContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
    expect(await screen.findByText(/Pas assez de parties/)).toBeInTheDocument();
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

describe("tier list : uniquement ce que montre la référence", () => {
  it("onglets Classé et Duo seulement", async () => {
    await open(mk());
    expect(screen.getAllByRole("tab").map((b) => b.textContent)).toEqual(["Classé", "Duo"]);
  });

  it("ni période ni bandeau sur la taille de l'échantillon", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ matches: 400 }));
    await open(bridge);
    expect(screen.queryByRole("group", { name: "Période" })).not.toBeInTheDocument();
    expect(screen.queryByText(/à analyser/)).not.toBeInTheDocument();
    expect(document.querySelector(".page-warn")).toBeNull();
  });

  it("triée par tier à l'ouverture : la flèche est sur la colonne Tier", async () => {
    const table = await open(mk());
    expect(within(table).getByRole("columnheader", { name: /Tier/ })).toHaveAttribute("aria-sort", "descending");
    expect(within(table).getByRole("columnheader", { name: /Rang/ })).toHaveAttribute("aria-sort", "none");
    expect(within(table).getAllByRole("row")[1]!.querySelector(".c-rank")).toHaveTextContent("1");
  });

  it("la part de voie donnée par le serveur l'emporte sur celle calculée à l'écran", async () => {
    const bridge = mk();
    const entries = sampleTierlist().entries.map((e) => ({ ...e, laneShare: 0.834 }));
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries }));
    const table = await open(bridge);
    expect(within(table).getAllByRole("row")[1]!.querySelector(".c-lane")).toHaveTextContent(/83,4\s%/);
  });

  it("évolution en pourcentage signé, colorée à partir d'un demi-point", async () => {
    const bridge = mk();
    const [a, , c, d] = sampleTierlist().entries;
    bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: [{ ...a!, winRateDelta: 0.007 }, { ...c!, winRateDelta: -0.001 }, { ...d!, winRateDelta: -0.02 }] }));
    const table = await open(bridge);
    const deltas = [...table.querySelectorAll(".tl-delta")];
    expect(deltas.map((e) => e.textContent!.replace(/\s+/g, " ").trim())).toEqual(["en hausse de +0,7 %", "en baisse de \u22120,1 %", "en baisse de \u22122,0 %"]);
    expect(deltas.map((e) => e.className)).toEqual(["tl-delta up", "tl-delta", "tl-delta down"]);
  });

  it("filtres en groupes : voies, rang et patch, hors-méta, recherche", async () => {
    await open(mk());
    const bar = screen.getByRole("region", { name: "Filtres de la tier list" });
    expect([...bar.children].map((e) => e.className)).toEqual(["pills icons", "tl-select", "tl-select short", "tl-switch", "tl-search"]);
  });
});

describe("tier list : aucun « ? », l'explication est sur le libellé", () => {
  it("tier et hors-méta s'expliquent au survol de leur nom", async () => {
    const table = await open(mk());
    const main = screen.getByRole("main");
    expect(main.querySelector(".tl-help")).toBeNull();
    expect(main.textContent).not.toContain("?");
    const tier = within(table).getByRole("button", { name: /^Tier/ });
    expect(tier.getAttribute("data-tip")).toMatch(/Winrate et popularité, comparés au même rôle/);
    expect(tier).toHaveAttribute("aria-description", tier.getAttribute("data-tip")!);
    const off = screen.getByRole("switch", { name: "Hors-méta" });
    expect(off.closest("label")!.getAttribute("data-tip")).toMatch(/Champions trop peu joués pour être classés/);
    expect(off).toHaveAttribute("aria-description", off.closest("label")!.getAttribute("data-tip")!);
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
    expect(foot.textContent).toMatch(/dans la tranche or\+\./);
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
