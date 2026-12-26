import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { METRICS, SECTIONS } from "./metrics";
import { sampleCatalog, sampleState, sampleStudio, sampleTierlist } from "../../fixtures";
import type { StudioMetric } from "../../generated/StudioMetric";
import type { StudioResponse } from "../../generated/StudioResponse";
import { choose, fakeBridge, type FakeBridge } from "../../testing";

const names = sampleCatalog().championNames;
const mk = () => {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getStudio.mockImplementation((metric, by) => Promise.resolve(sampleStudio({ metric, by })));
  return bridge;
};

/** Rangé dans la fiche champion, à côté de ses builds. */
async function open(bridge: FakeBridge) {
  bridge.getTierlist.mockResolvedValue(sampleTierlist());
  bridge.getCatalog.mockResolvedValue(sampleCatalog());
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="tierlist" />
    </BridgeContext.Provider>,
  );
  await userEvent.click((await screen.findAllByRole("button", { name: new RegExp(names[103]!) }))[0]!);
  await userEvent.click(await screen.findByRole("button", { name: "Data Studio" }));
  return screen.findByRole("navigation", { name: "Mesures" });
}
const metric = async (name: string) => userEvent.click(within(screen.getByRole("navigation", { name: "Mesures" })).getByRole("button", { name }));
const rows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);
const first = () => rows().map((r) => within(r).getByRole("rowheader").textContent);

describe("Data Studio : registre", () => {
  it("chaque mesure du serveur y est une fois, avec sa phrase, dans une rubrique du sommaire", () => {
    // `tsc` refuse cette table s'il manque une mesure ou s'il y en a une de trop.
    const all: Record<StudioMetric, true> = {
      kills: true, deaths: true, assists: true, cs: true, gold: true, damage: true, damage_taken: true, vision: true, duration: true,
      win_blue: true, win_red: true, win_early: true, win_late: true, solo_kills: true, time_dead: true, first_blood: true, pentakills: true,
      control_wards: true, plates: true, skillshots_dodged: true, pings: true, casts_q: true, casts_w: true, casts_e: true, casts_r: true,
      flash_d: true, flash_f: true, win_flash_d: true, win_flash_f: true, dragons: true, barons: true, cs_15: true, gold_15: true, xp_15: true,
      kda: true, objectives_stolen: true, void_grubs: true, heralds: true, surrender_win: true, surrender_loss: true, ghost_cleanse: true,
    };
    expect(METRICS.flatMap((m) => [...m.metrics]).sort()).toEqual(Object.keys(all).sort());
    for (const m of METRICS) expect(SECTIONS.map((s) => s.id)).toContain(m.section);
    expect(new Set(METRICS.map((m) => m.id)).size).toBe(METRICS.length);
  });
});

describe("Data Studio : tableau", () => {
  it("place, champion, valeur et parties ; sous le minimum, la ligne est masquée et c'est écrit", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("table");
    expect(bridge.getStudio).toHaveBeenCalledTimes(1);
    expect(bridge.getStudio).toHaveBeenCalledWith("kills", "champion", null, "DIAMOND", null);
    expect(first()).toEqual([names[103], names[64]]);
    expect(rows()[0]).toHaveTextContent(/1.*7,40.*412/);
    expect(screen.getByText("1 ligne masquée : moins de 30 parties.")).toBeInTheDocument();
    const day = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" }).format(Date.now() - 6 * 86_400_000);
    expect(screen.getByText(new RegExp(`Patch 26\\.10 · diamant\\+ · depuis le ${day}`))).toBeInTheDocument();
  });

  it("morts : le plus petit d'abord ; le tri se renverse et suit les parties", async () => {
    await open(mk());
    await metric("Morts");
    await waitFor(() => expect(first()).toEqual([names[64], names[103]]));
    const table = screen.getByRole("table");
    await userEvent.click(within(table).getByRole("button", { name: /Valeur/ }));
    expect(first()).toEqual([names[103], names[64]]);
    await userEvent.click(within(table).getByRole("button", { name: /Parties/ }));
    expect(within(table).getByRole("columnheader", { name: /Parties/ })).toHaveAttribute("aria-sort", "descending");
    expect(first()).toEqual([names[103], names[64]]);
  });

  it("recherche, voie et tranche", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("table");
    await userEvent.type(screen.getByRole("searchbox", { name: "Rechercher un champion" }), names[64]!.slice(0, 3));
    expect(first()).toEqual([names[64]]);
    expect(rows()[0]).toHaveTextContent(/^2/);
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Mid" }));
    expect(bridge.getStudio).toHaveBeenLastCalledWith("kills", "champion", "mid", "DIAMOND", null);
    choose(screen.getByRole("combobox", { name: "Tranche" }), "GOLD");
    expect(bridge.getStudio).toHaveBeenLastCalledWith("kills", "champion", "mid", "GOLD", null);
  });

  it("par rang : tous les rangs demandés, noms français, du plus bas au plus haut", async () => {
    const bridge = mk();
    await open(bridge);
    await userEvent.click(await screen.findByRole("tab", { name: "Rang" }));
    expect(bridge.getStudio).toHaveBeenLastCalledWith("kills", "tier", null, null, null);
    await waitFor(() => expect(first()).toEqual(["Or", "Diamant"]));
    expect(screen.queryByRole("searchbox", { name: "Rechercher un champion" })).not.toBeInTheDocument();
  });

  it("le champion mène à sa page", async () => {
    await open(mk());
    await screen.findByRole("table");
    // La ligne du champion de la fiche ressort.
    expect(rows().map((r) => r.classList.contains("me"))).toEqual([true, false]);
    await userEvent.click(screen.getByRole("button", { name: `Ouvrir la page de ${names[64]}` }));
    expect(await screen.findByRole("main", { name: names[64] })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Build" })).toHaveAttribute("aria-pressed", "true");
  });

  it("côté bleu et rouge : deux mesures, deux barres par ligne", async () => {
    const bridge = mk();
    bridge.getStudio.mockImplementation((m, by) =>
      Promise.resolve(sampleStudio({ metric: m, by, unit: "percent", rows: [{ championId: 103, tier: null, games: 200, value: m === "win_red" ? 0.47 : 0.53, perMinute: null }] })),
    );
    await open(bridge);
    await metric("Victoires par côté");
    await screen.findByRole("columnheader", { name: /Côté rouge/ });
    expect(bridge.getStudio).toHaveBeenCalledWith("win_blue", "champion", null, "DIAMOND", null);
    expect(bridge.getStudio).toHaveBeenCalledWith("win_red", "champion", null, "DIAMOND", null);
    expect(rows()[0]).toHaveTextContent(/53,0\s%.*200.*47,0\s%.*200/);
    expect(rows()[0]!.querySelectorAll(".studio-bar")).toHaveLength(2);
  });

  it("durées en minutes, valeurs par minute quand le serveur les donne", async () => {
    const bridge = mk();
    bridge.getStudio.mockImplementation((m, by) =>
      Promise.resolve(sampleStudio({ metric: m, by, unit: m === "duration" ? "seconds" : "count", rows: [{ championId: 103, tier: null, games: 50, value: m === "duration" ? 1834.6 : 20512.4, perMinute: m === "duration" ? null : 671.3 }] })),
    );
    await open(bridge);
    await metric("Dégâts aux champions");
    await waitFor(() => expect(rows()[0]).toHaveTextContent(/20\s512/));
    expect(screen.getByRole("columnheader", { name: /Par minute/ })).toBeInTheDocument();
    await metric("Durée des parties");
    await waitFor(() => expect(rows()[0]).toHaveTextContent("30:35"));
    expect(screen.queryByRole("columnheader", { name: /Par minute/ })).not.toBeInTheDocument();
  });
});

describe("Data Studio : états", () => {
  it("une réponse tardive d'une autre mesure est ignorée", async () => {
    const bridge = mk();
    let late = (_: StudioResponse) => {};
    bridge.getStudio.mockImplementation((m, by) =>
      m === "kills" ? new Promise<StudioResponse>((resolve) => (late = resolve)) : Promise.resolve(sampleStudio({ metric: m, by })),
    );
    await open(bridge);
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Chargement");
    await metric("Morts");
    await screen.findByRole("table");
    await act(async () => late(sampleStudio({ metric: "kills", rows: [] })));
    expect(rows()).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 2, name: "Morts" })).toBeInTheDocument();
  });

  it("en attendant la nouvelle mesure, les chiffres de la précédente ne restent pas sous son titre", async () => {
    const bridge = mk();
    bridge.getStudio.mockImplementation((m, by) => (m === "kills" ? Promise.resolve(sampleStudio({ metric: m, by })) : new Promise<StudioResponse>(() => {})));
    await open(bridge);
    await screen.findByRole("table");
    await metric("Morts");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("mesure encore vide : données en cours, sans date inventée", async () => {
    const bridge = mk();
    bridge.getStudio.mockImplementation((m, by) => Promise.resolve(sampleStudio({ metric: m, by, sinceMs: null, rows: [] })));
    await open(bridge);
    expect(await screen.findByText(/Pas encore de données/)).toBeInTheDocument();
    expect(screen.queryByText(/depuis le/)).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("toutes les lignes sous le minimum : le dit", async () => {
    const bridge = mk();
    bridge.getStudio.mockImplementation((m, by) => Promise.resolve(sampleStudio({ metric: m, by, minGames: 1000 })));
    await open(bridge);
    expect(await screen.findByText("3 lignes masquées : moins de 1 000 parties.".replace("1 000", "1\u202f000"), { normalizer: (s) => s })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("serveur ancien : message clair", async () => {
    const bridge = mk();
    bridge.getStudio.mockRejectedValue("not_found");
    await open(bridge);
    expect(await screen.findByText(/Serveur à mettre à jour/)).toBeInTheDocument();
  });

  it("serveur injoignable : Réessayer redemande", async () => {
    const bridge = mk();
    bridge.getStudio.mockRejectedValueOnce("unreachable");
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("le titre de la mesure choisie revient à l'écran", async () => {
    const seen: string[] = [];
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this.textContent ?? "");
    };
    try {
      await open(mk());
      await metric("Lancers de R");
      expect(seen.some((s) => s.startsWith("Lancers de R"))).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });

  it("se parcourt au clavier", async () => {
    await open(mk());
    const button = within(screen.getByRole("navigation", { name: "Mesures" })).getByRole("button", { name: "Morts" });
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("heading", { level: 2, name: "Morts" })).toBeInTheDocument();
  });
});

describe("Data Studio : côtés et période", () => {
  it("montre les côtés bleu et rouge en colonnes et permet de choisir le patch", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getStudio.mockImplementation((metric, by) => {
      const base = sampleStudio({ metric, by });
      return Promise.resolve({
        ...base,
        patches: ["26.10", "26.9"],
        rows: [{ championId: 103, tier: null, games: 500, value: 6, perMinute: null, blue: { games: 260, value: 6.5 }, red: { games: 240, value: 5.5 } }],
      });
    });
    await open(bridge);
    expect(await screen.findByRole("columnheader", { name: /Côté bleu/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Côté rouge/ })).toBeInTheDocument();
    expect(screen.getByText("6,50")).toBeInTheDocument();
    choose(screen.getByRole("combobox", { name: /Période/ }), "26.9");
    expect(bridge.getStudio).toHaveBeenLastCalledWith("kills", "champion", null, "DIAMOND", null, "26.9");
  });
});

describe("Data Studio : vue d'ensemble", () => {
  const hours = Array.from({ length: 24 }, (_, h) => (h === 14 ? 30 : h === 3 ? 10 : 0));
  const overview = {
    patch: "26.10", patches: ["26.10"], matches: 40,
    ranks: [{ tier: "GOLD" as const, games: 10 }, { tier: "DIAMOND" as const, games: 30 }],
    bans: [{ championId: 64, bans: 20 }, { championId: 103, bans: 4 }],
    hours, icons: [{ iconId: 29, players: 12 }], iconPlayers: 48,
  };

  it("dit d'où viennent les chiffres : parties analysées, bannissements, heures locales", async () => {
    const bridge = mk();
    bridge.getStudioOverview.mockResolvedValue(overview);
    await open(bridge);
    await userEvent.click(screen.getByRole("tab", { name: "Ensemble" }));
    const ranks = await screen.findByRole("region", { name: "Parties par rang" });
    expect(within(ranks).getByRole("img", { name: /pas la répartition des joueurs/ })).toBeInTheDocument();
    expect(ranks).toHaveTextContent(/Or.*25.*%.*Diamant.*75.*%/i);
    const bans = screen.getByRole("region", { name: "Plus bannis" });
    expect(bans).toHaveTextContent(new RegExp(`${names[64]}.*50`));
    const clock = screen.getByRole("region", { name: "Heure de début des parties" });
    const local = (14 - Math.round(new Date().getTimezoneOffset() / 60) + 24) % 24;
    expect(within(clock).getByRole("listitem", { name: new RegExp(`^${local} h : 75`) })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Mesures" })).toBeNull();
  });

  it("un serveur antérieur est annoncé", async () => {
    const bridge = mk();
    await open(bridge);
    await userEvent.click(screen.getByRole("tab", { name: "Ensemble" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/serveur/i);
  });
});
