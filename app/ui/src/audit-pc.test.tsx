// Corrections de l'audit fait sur un vrai PC.
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "./bridge";
import { leadOf } from "./components/build/BuildCard";
import CompareTable from "./components/compare/CompareTable";
import { usePlayerHistory } from "./components/profile/usePlayerHistory";
import Select from "./components/Select";
import DuoTab from "./components/tierlist/DuoTab";
import { sampleCatalog, sampleDuo, sampleHistory, sampleState } from "./fixtures";
import { count, patchName, signed } from "./format";
import type { BuildOption } from "./generated/BuildOption";
import { push, start } from "./nav-history";
import { fakeBridge } from "./testing";

describe("numéro de patch", () => {
  it("celui que voit le joueur", () => {
    expect(["16.24", "15.1", "14.24", "26.24", ""].map(patchName)).toEqual(["26.24", "25.1", "14.24", "26.24", ""]);
  });
});

it("écart signé : mêmes séparateurs que les autres nombres", () => {
  expect(signed(1506)).toBe(`+${count(1506)}`);
});

describe("liste avec recherche", () => {
  const NAMES = ["Tous", "Aatrox", "Évelynn", "Yasuo", "Yone"];
  function Host({ search }: { search?: boolean }) {
    const [value, setValue] = useState("Tous");
    return <Select search={search} label="Champion" value={value} onChange={setValue} options={NAMES.map((n) => ({ value: n, label: n }))} />;
  }
  const box = () => screen.getByRole("combobox");

  it("on tape un bout du nom, sans accent, puis Entrée", async () => {
    render(<Host search />);
    await userEvent.click(box());
    await userEvent.keyboard("eve");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Évelynn"]);
    await userEvent.keyboard("{Enter}");
    expect(box()).toHaveTextContent("Évelynn");
    expect(box()).toHaveFocus();
  });

  it("rien trouvé : c'est dit, et Échap referme", async () => {
    render(<Host search />);
    await userEvent.click(box());
    await userEvent.keyboard("zz{Enter}");
    expect(screen.getByRole("option")).toHaveTextContent("Aucun résultat");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box()).toHaveTextContent("Tous");
  });

  it("sans recherche, plusieurs lettres tapées de suite font un mot", async () => {
    render(<Host />);
    await userEvent.click(box());
    await userEvent.keyboard("yo{Enter}");
    expect(box()).toHaveTextContent("Yone");
  });
});

it("comparateur : deux chiffres écrits pareil n'ont pas de gagnant", () => {
  render(<CompareTable label="x" names={["A", "B"]} rows={[{ id: "wr", label: "Winrate", better: "high", cells: [{ value: 0.5012, text: "50,1 %" }, { value: 0.5009, text: "50,1 %" }] }]} />);
  expect(document.querySelector(".cmp-best")).toBeNull();
});

it("builds qui commencent pareil : nommés par ce qui les distingue", () => {
  const build = (rune: number, core: number[]) => ({ core, runes: { perkIds: [rune] } }) as unknown as BuildOption;
  const a = build(1, [10, 20, 30]);
  const b = build(1, [10, 21, 30]);
  const c = build(2, [11, 20, 30]);
  expect([a, b, c].map((x) => leadOf(x, [a, b, c]))).toEqual([{ item: 20 }, { item: 21 }, { item: 11 }]);
  const d = build(2, [10, 20, 30]);
  expect([a, d].map((x) => leadOf(x, [a, d]))).toEqual([{ rune: 1 }, { rune: 2 }]);
});

it("duo : trié par synergie, puis par la colonne choisie", async () => {
  const bridge = fakeBridge(sampleState({ phase: "idle" }));
  const base = sampleDuo().pairs[0]!;
  bridge.getDuo.mockResolvedValue(
    sampleDuo({ pairs: [{ ...base, first: 1, synergy: 0.01, games: 900 }, { ...base, first: 2, synergy: 0.05, games: 60 }, { ...base, first: 3, synergy: 0.03, games: 300 }] }),
  );
  render(createElement(BridgeContext.Provider, { value: bridge }, <DuoTab tier="GOLD" max={null} patch={null} catalog={sampleCatalog()} onChampion={() => {}} />));
  const table = await screen.findByRole("table");
  const games = () => [...table.querySelectorAll("td.c-games")].map((c) => c.textContent);
  expect(games()).toEqual(["60", "300", "900"]);
  expect(within(table).getByRole("columnheader", { name: "Synergie" })).toHaveAttribute("aria-sort", "descending");
  await userEvent.click(within(table).getByRole("button", { name: "Parties" }));
  expect(games()).toEqual(["900", "300", "60"]);
});

it("un onglet intérieur est une étape du retour arrière", () => {
  const profile = { tab: "profile", championId: null, friend: null } as const;
  const h = push(start(profile), { ...profile, view: "champions" });
  expect(h.entries).toHaveLength(2);
  expect(push(h, { ...profile, view: "champions" }).entries).toHaveLength(2);
});

it("les chiffres du profil ne bougent plus quand la liste s'allonge", async () => {
  const bridge = fakeBridge(sampleState());
  let n = 0;
  bridge.getHistory.mockImplementation((puuid, from) => {
    const page = sampleHistory(0, puuid);
    return Promise.resolve({ ...page, start: from, hasMore: true, matches: page.matches.map((m) => ({ ...m, matchId: `M${n++}` })) });
  });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(BridgeContext.Provider, { value: bridge }, children);
  const { result } = renderHook(() => usePlayerHistory("p"), { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  const more = async () => {
    const before = result.current.matches.length;
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.matches.length).toBeGreaterThan(before));
  };
  await more();
  const seen = result.current.recent;
  expect(seen).not.toBeNull();
  await more();
  expect(result.current.recent).toBe(seen);
});

vi.setConfig({ testTimeout: 15_000 });
