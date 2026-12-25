import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ME_PUUID, sampleCatalog, sampleHistory, withScores } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import MatchDetail from "./MatchDetail";

const page = () => withScores(sampleHistory(0, ME_PUUID));

function show(over: Partial<MatchSummary> = {}, scored = true) {
  const h = page();
  const match = { ...h.matches[0]!, ...over };
  const onBack = vi.fn();
  const onPlayer = vi.fn();
  const view = render(
    <MatchDetail
      open={{ match, scores: scored ? h.scores[0]!.players : undefined, puuid: ME_PUUID }}
      catalog={sampleCatalog()}
      rank={{ tier: "EMERALD", division: "II", lp: 64 } as never}
      lp={18}
      onBack={onBack}
      onPlayer={onPlayer}
    />,
  );
  return { ...view, match, onBack, onPlayer };
}

describe("détail d'une partie", () => {
  it("carte d'en-tête : joueur, file, note et résultat", () => {
    show();
    const head = screen.getByRole("region", { name: "Résumé de la partie" });
    expect(within(head).getByRole("heading", { level: 1 })).toHaveTextContent("Lavande");
    expect(head).toHaveTextContent("Victoire");
    expect(head).toHaveTextContent("Classée solo/duo");
    expect(head).toHaveTextContent("+18");
    expect(within(head).getByText("Note 60 sur 100")).toBeInTheDocument();
  });

  it("tableau des scores : une note par joueur, aucune place de 1 à 10", async () => {
    const { container } = show();
    await userEvent.click(screen.getByRole("tab", { name: "Tableau des scores" }));
    expect(screen.queryByRole("columnheader", { name: "Place" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^(1er|\d+e)$/)).not.toBeInTheDocument();
    expect(container.querySelectorAll(".gd-score")).toHaveLength(10);
  });

  it("ouvert sur le duel d'un remake sans rôles : le tableau des scores", () => {
    const h = page();
    const match = h.matches[0]!;
    const noRoles = { ...match, remake: true, participants: match.participants.map((p) => ({ ...p, position: "" })) };
    render(<MatchDetail open={{ match: noRoles, puuid: ME_PUUID }} catalog={sampleCatalog()} rank={null} lp={0} initialView="duel" onPlayer={vi.fn()} />);
    expect(screen.queryByRole("tab", { name: "Duel" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { selected: true })).toHaveAttribute("id", "gd-tab-scoreboard");
    expect(screen.getByRole("region", { name: "Résumé de la partie" })).toHaveTextContent("±0 LP");
  });

  it("bande de 5 stats", () => {
    show();
    const band = screen.getByRole("list", { name: "Chiffres clés" });
    expect(within(band).getAllByRole("listitem")).toHaveLength(5);
    for (const label of ["KDA", "Participation", "Sbires", "Dégâts aux champions", "Score de vision"]) {
      expect(band).toHaveTextContent(label);
    }
  });

  it("Origine et Fin vont au premier et au dernier onglet, le panneau revient en fondu", async () => {
    const faded: string[] = [];
    Object.assign(HTMLElement.prototype, {
      animate(this: HTMLElement) {
        faded.push(this.className);
      },
    });
    show();
    const tabs = screen.getAllByRole("tab");
    expect(faded).toEqual([]);
    tabs[0]!.focus();
    await userEvent.keyboard("{End}");
    expect(tabs[4]).toHaveFocus();
    expect(tabs[4]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Home}");
    expect(tabs[0]).toHaveFocus();
    expect(faded).toContain("gd-panel");
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });

  it("onglets au clavier ; le tableau des scores est ouvert d'abord", async () => {
    show();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Tableau des scores", "Duel", "Équipement", "Détails", "Avancé"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    tabs[0]!.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(tabs[4]).toHaveFocus();
  });

  it("tableau des scores : deux équipes, dix joueurs, ma ligne, objectifs et bans", () => {
    show();
    const tables = screen.getAllByRole("table");
    expect(tables).toHaveLength(2);
    expect(tables.flatMap((t) => within(t).getAllByRole("rowheader"))).toHaveLength(10);
    expect(within(tables[0]!).getByText("Toi").closest("tr")).toHaveClass("me");
    expect(screen.getByText("MVP")).toBeInTheDocument();
    const blue = screen.getByRole("region", { name: /Équipe bleue/ });
    expect(blue).toHaveTextContent(/Tourelles\s*9/);
    expect(within(blue).getByRole("list", { name: "Bans" }).children).toHaveLength(2);
  });

  it("partie stockée sans les équipes : ni objectifs ni bans inventés", () => {
    show({ teams: [] });
    expect(screen.queryByText(/Tourelles/)).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Bans" })).not.toBeInTheDocument();
  });

  it("comparaison d'équipes : quatre mesures, bleu contre rouge", () => {
    show();
    const cmp = screen.getByRole("list", { name: "Comparaison des équipes" });
    expect(within(cmp).getAllByRole("listitem")).toHaveLength(4);
    expect(cmp).toHaveTextContent("Éliminations");
    expect(cmp).toHaveTextContent("Vision");
  });

  it("sans notes : pas d'anneau ni de note inventée", () => {
    show({}, false);
    expect(screen.queryByText(/Note \d+ sur 100/)).not.toBeInTheDocument();
  });

  it("clic sur un joueur : son profil", async () => {
    const { onPlayer, match } = show();
    const other = match.participants.find((p) => p.puuid !== ME_PUUID)!;
    await userEvent.click(screen.getByRole("button", { name: `Ouvrir le profil de ${other.gameName}#${other.tagLine}` }));
    expect(onPlayer).toHaveBeenCalledWith({ gameName: other.gameName, tagLine: other.tagLine });
  });

  it("équipement : on choisit un des dix champions", async () => {
    const { match } = show();
    await userEvent.click(screen.getByRole("tab", { name: "Équipement" }));
    const picker = screen.getByRole("group", { name: "Joueur affiché" });
    const buttons = within(picker).getAllByRole("button");
    expect(buttons).toHaveLength(10);
    const panel = screen.getByRole("tabpanel");
    for (const name of ["Runes", "Sorts", "Objets en fin de partie"]) {
      expect(within(panel).getByRole("heading", { name })).toBeInTheDocument();
    }
    await userEvent.click(buttons[9]!);
    expect(buttons[9]).toHaveAttribute("aria-pressed", "true");
    const last = [...match.participants].sort((a, b) => a.teamId - b.teamId)[9]!;
    expect(panel).toHaveTextContent(last.gameName);
  });

  it("détails : matrice filtrable, ma colonne surlignée", async () => {
    show();
    await userEvent.click(screen.getByRole("tab", { name: "Détails" }));
    const table = screen.getByRole("table", { name: "Toutes les stats" });
    expect(within(table).getAllByRole("columnheader", { name: /#/ })).toHaveLength(10);
    expect(table.querySelectorAll("thead th.mine")).toHaveLength(1);
    await userEvent.type(screen.getByRole("searchbox", { name: "Chercher une stat" }), "pentakill");
    expect(within(table).getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["Pentakills"]);
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByRole("status")).toHaveTextContent("Aucune stat");
  });

  it("retour à la liste", async () => {
    const { onBack } = show();
    await userEvent.click(screen.getByRole("button", { name: "← Historique" }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe("détail d'une partie : équipement et statistiques complètes", () => {
  it("donne les dégâts et leur part dans l'équipe en tête", () => {
    show();
    const band = screen.getByRole("list", { name: "Chiffres clés" });
    expect(band).toHaveTextContent(/Dégâts aux champions · \d+,\d\s% de l'équipe/);
  });

  it("écrit le champion et le #tag sous chaque nom, mon rang en plus", () => {
    const { match } = show();
    const lines = [...document.querySelectorAll(".gd-under")].map((e) => e.textContent);
    expect(lines).toHaveLength(10);
    const first = match.participants.find((p) => p.teamId === 100)!;
    expect(lines[0]).toContain(first.championName);
    expect(lines[0]).toContain(`#${first.tagLine}`);
    expect(document.querySelector("tr.me .gd-under .gd-rk")).toHaveTextContent("Émeraude II");
  });

  it("montre arbres de runes, sorts lancés et pings", async () => {
    show();
    await userEvent.click(screen.getByRole("tab", { name: "Équipement" }));
    const panel = screen.getByRole("tabpanel");
    for (const name of ["Sorts lancés", "Pings"]) expect(within(panel).getByRole("heading", { name })).toBeInTheDocument();
    expect(panel.querySelectorAll(".gd-tree")).toHaveLength(2);
  });

  it("compte au moins 53 stats, avec la vraie plus longue série", async () => {
    show();
    await userEvent.click(screen.getByRole("tab", { name: "Détails" }));
    expect(Number(screen.getByText(/\d+ stats/).textContent!.split(" ")[0])).toBeGreaterThanOrEqual(53);
    const table = screen.getByRole("table", { name: "Toutes les stats" });
    for (const name of ["Plus longue série", "Plus gros enchaînement"]) expect(within(table).getByRole("rowheader", { name })).toBeInTheDocument();
  });

  it("met des tirets quand la partie n'a pas ces chiffres", async () => {
    const old = page().matches[0]!;
    show({ participants: old.participants.map((p) => ({ ...p, extras: null, largestKillingSpree: null })) });
    await userEvent.click(screen.getByRole("tab", { name: "Détails" }));
    const row = within(screen.getByRole("table", { name: "Toutes les stats" })).getByRole("rowheader", { name: "Plus longue série" }).closest("tr")!;
    expect(row.textContent).toBe("Plus longue série" + "—".repeat(10));
    await userEvent.click(screen.getByRole("tab", { name: "Équipement" }));
    expect(screen.queryByRole("heading", { name: "Sorts lancés" })).toBeNull();
  });
});
