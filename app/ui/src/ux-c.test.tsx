import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState, sampleTierlist } from "./fixtures";
import type { TierListResponse } from "./generated/TierListResponse";
import { fakeBridge, type FakeBridge, choose } from "./testing";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

async function open(bridge: FakeBridge, tab?: RegExp) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={tab ? undefined : "champion"} />
    </BridgeContext.Provider>,
  );
  if (tab) await userEvent.click(await screen.findByRole("button", { name: tab }));
}

describe("tableaux", () => {
  it("un clic sur une cellule ouvre le champion, une fois ; l'en-tête n'ouvre rien", async () => {
    const bridge = mk();
    await open(bridge, /Tier list/);
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("row")[1]).toHaveClass("is-clickable");
    await userEvent.click(within(table).getByRole("button", { name: /^Tier/ }));
    expect(screen.getByRole("table")).toBeInTheDocument();
    await userEvent.click(within(table).getAllByRole("row")[1]!.querySelector(".c-games")!);
    await waitFor(() => expect(bridge.getChampionStats).toHaveBeenCalledTimes(1));
  });

  it("un texte sélectionné dans la ligne n'ouvre rien", async () => {
    const bridge = mk();
    await open(bridge, /Tier list/);
    const row = within(await screen.findByRole("table")).getAllByRole("row")[1]!;
    const cell = row.querySelector(".c-games")!;
    window.getSelection()!.selectAllChildren(cell);
    fireEvent.click(cell);
    expect(screen.getByRole("table")).toBeInTheDocument();
    window.getSelection()!.removeAllRanges();
  });

  it("le sens du tri est une icône, présente sur toutes les colonnes triables", async () => {
    await open(mk(), /Tier list/);
    const table = await screen.findByRole("table");
    const sorts = table.querySelectorAll(".tl-sort");
    expect(table.querySelectorAll(".tl-sort .sort-mark svg")).toHaveLength(sorts.length);
    expect(table.textContent).not.toMatch(/[▲▼]/);
  });
});

describe("onglets au clavier", () => {
  it("flèches, Début et Fin dans la tier list", async () => {
    await open(mk(), /Tier list/);
    const tabs = await screen.findAllByRole("tab");
    tabs[0]!.focus();
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    await userEvent.keyboard("{ArrowRight}");
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{End}");
    expect(tabs[tabs.length - 1]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Home}");
    expect(tabs[0]).toHaveFocus();
  });
});

describe("changement de filtre", () => {
  it("les lignes restent, occupées, jusqu'à la nouvelle réponse ; l'ancienne demande tardive est ignorée", async () => {
    const bridge = mk();
    const answers: ((d: TierListResponse) => void)[] = [];
    await open(bridge, /Tier list/);
    await screen.findByRole("table");
    bridge.getTierlist.mockImplementation(() => new Promise((r) => answers.push(r)));
    choose(screen.getByLabelText("Tranche"), "GOLD");
    const box = screen.getByRole("table").closest("[aria-busy]")!;
    expect(box).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(/Chargement de la tier list/)).not.toBeInTheDocument();
    choose(screen.getByLabelText("Tranche"), "SILVER");
    await act(async () => answers[1]!({ ...sampleTierlist(), matches: 9999, bracket: "SILVER" }));
    await act(async () => answers[0]!({ ...sampleTierlist(), matches: 1, bracket: "GOLD" }));
    expect(screen.getByRole("table").closest("[aria-busy]")).toBeNull();
    expect(screen.getAllByText(/9\s999/).length).toBeGreaterThan(0);
  });
});

describe("états vides", () => {
  it("recherche sans résultat : « Effacer la recherche » rend les lignes", async () => {
    await open(mk(), /Tier list/);
    await screen.findByRole("table");
    await userEvent.type(screen.getByPlaceholderText("Rechercher un champion"), "zzzz");
    await userEvent.click(screen.getByRole("button", { name: "Effacer la recherche" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Rechercher un champion")).toHaveValue("");
  });

  it("Champion sans champion : le bouton ouvre la tier list", async () => {
    await open(mk());
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir la tier list" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("Comparateur vide : « Choisir un champion » ouvre la case A", async () => {
    await open(mk(), /Comparateur/);
    await userEvent.click(await screen.findByRole("button", { name: "Choisir un champion" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Choisir un champion" })).toHaveFocus();
  });
});

describe("recherche d'adversaire", () => {
  async function finder() {
    await open(mk(), /Tier list/);
    const table = await screen.findByRole("table");
    await userEvent.click(within(table).getAllByRole("button", { name: /Ouvrir/ })[0]!);
    const button = await screen.findByRole("button", { name: "Choisir un adversaire" });
    await userEvent.click(button);
    expect(screen.getByRole("searchbox", { name: /adversaire/i })).toHaveFocus();
    return button;
  }

  it("Échap la ferme et rend le focus au bouton", async () => {
    const button = await finder();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(button).toHaveFocus();
  });

  it("un clic dehors la ferme", async () => {
    await finder();
    await userEvent.click(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
