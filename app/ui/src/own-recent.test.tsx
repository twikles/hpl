// Le profil d'un ami chargé : ses parties ne deviennent jamais « mes » champions.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleDraft, sampleSettings, sampleState, sampleTierlist, tierEntry } from "./fixtures";
import type { AppState } from "./generated/AppState";
import { fakeBridge } from "./testing";

beforeEach(() => localStorage.clear());

/** Ouvre l'accueil, cherche `name` (s'il est donné), puis passe à l'onglet `tab`. */
async function visit(state: AppState, tab: RegExp, name?: string) {
  const bridge = fakeBridge(state, sampleSettings());
  // Des adversaires connus sur les voies : les contres ont de quoi être demandés.
  const ids = [266, 64, 103, 222, 412, 122, 245, 238, 51, 99];
  const roles = ["top", "jungle", "mid", "adc", "support"] as const;
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: ids.map((id, i) => tierEntry(id, roles[i % 5]!, { games: 900 })) }));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  const user = userEvent.setup();
  await waitFor(() => expect(bridge.getProfile).toHaveBeenCalled());
  if (name) {
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard(`${name}#EUW{Enter}`);
    await screen.findByRole("heading", { level: 1, name: "Profil" });
    await waitFor(() => expect(bridge.getProfile).toHaveBeenCalledWith(name, "EUW"));
  }
  const nav = screen.getByRole("navigation", { name: "Navigation" });
  await user.click(within(nav).getByRole("button", { name: tab }));
  return bridge;
}

describe("« mes champions » avec le profil d'un ami chargé", () => {
  const picking = () => {
    const draft = sampleDraft({ phase: "BAN_PICK" });
    draft.allies = draft.allies.map((p) => (p.me ? { ...p, championId: 0 } : p));
    return sampleState({ selection: null, stats: null, labels: null, queueId: 420, draft });
  };
  const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null });
  const recents = () => screen.queryByRole("list", { name: "Mes champions récents" });

  it("contres : les miens sont envoyés, jamais les siens", async () => {
    const mine = await visit(picking(), /Sélection/);
    await waitFor(() => expect(mine.getCounters).toHaveBeenCalled());
    await waitFor(() => expect(mine.getCounters.mock.lastCall![4]).not.toHaveLength(0));
  });

  it("contres : rien après la recherche d'un ami", async () => {
    const bridge = await visit(picking(), /Sélection/, "Copain");
    await waitFor(() => expect(bridge.getCounters).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 100));
    expect(bridge.getCounters.mock.lastCall![4]).toEqual([]);
  });

  it("En cours hors partie : mes champions récents, les miens seulement", async () => {
    await visit(idle(), /En cours/);
    await screen.findByText(/pas en partie/i);
    await waitFor(() => expect(recents()).toBeInTheDocument());
  });

  it("En cours hors partie : pas ceux d'un ami", async () => {
    await visit(idle(), /En cours/, "Copain");
    await screen.findByText(/pas en partie/i);
    expect(recents()).toBeNull();
  });
});
