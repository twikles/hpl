import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState, sampleTierlist } from "../fixtures";
import { choose, fakeBridge, type FakeBridge } from "../testing";

const DAY = 86_400_000;
const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const period = (days: number, sinceMs: number | null) => ({ ...sampleTierlist(), patch: "", previousPatch: null, matches: 1234, days, sinceMs });
const dayOf = (ms: number) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(ms);

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
  await screen.findByRole("table");
}
const days = () => screen.getByRole("group", { name: "Période" });
const pick = (name: string) => userEvent.click(within(days()).getByRole("button", { name }));
const patchBox = () => screen.getByRole("combobox", { name: "Patch" });

describe("Tier list sur une période", () => {
  it("demande la période sans patch et écrit sa date de début et ses parties", async () => {
    const bridge = mk();
    const since = Date.now() - 7 * DAY + 3_600_000;
    bridge.getTierlist.mockImplementation((_r, _t, _m, _p, _o, d) => Promise.resolve(d ? period(d, since) : sampleTierlist()));
    await open(bridge);
    await pick("7 j");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, null, false, 7);
    const line = await screen.findByText(new RegExp(`Depuis le ${dayOf(since).replace(".", "\\.")} · 1\\s234 parties`), { selector: ".tl-period" });
    expect(line).not.toHaveTextContent("ne couvrent pas");
    expect(screen.queryByText(/Pas de patch précédent/)).not.toBeInTheDocument();
    expect(within(days()).getByRole("button", { name: "7 j" })).toHaveAttribute("aria-pressed", "true");
    expect(patchBox()).toHaveTextContent("—");
  });

  it("dit que la période n'est couverte qu'en partie", async () => {
    const bridge = mk();
    bridge.getTierlist.mockImplementation((_r, _t, _m, _p, _o, d) => Promise.resolve(d ? period(d, Date.now() - 9 * DAY) : sampleTierlist()));
    await open(bridge);
    await pick("30 j");
    expect(await screen.findByText(/ne couvrent pas les 30 jours/)).toBeInTheDocument();
  });

  it("période sans aucune partie : le dit, sans date", async () => {
    const bridge = mk();
    bridge.getTierlist.mockImplementation((_r, _t, _m, _p, _o, d) => Promise.resolve(d ? { ...period(d, null), matches: 0, entries: [] } : sampleTierlist()));
    await open(bridge);
    await pick("14 j");
    expect(await screen.findByText("Aucune partie analysée sur les 14 derniers jours.")).toBeInTheDocument();
    expect(screen.queryByText(/Depuis le/)).not.toBeInTheDocument();
  });

  it("choisir un patch retire la période, et l'inverse", async () => {
    const bridge = mk();
    await open(bridge);
    await pick("7 j");
    await screen.findByText(/Depuis le/, { selector: ".tl-period" });
    choose(patchBox(), "26.10");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, "26.10");
    expect(within(days()).getByRole("button", { name: "Patch" })).toHaveAttribute("aria-pressed", "true");
    await pick("14 j");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, null, false, 14);
    // Le patch choisi avant la période est oublié : retour au patch en cours.
    await pick("Patch");
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, null);
  });

  it("un ancien serveur ignore la période : aucune période n'est affirmée", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue(sampleTierlist());
    await open(bridge);
    await pick("7 j");
    expect(await screen.findByText(/ne sait pas filtrer par période/)).toHaveTextContent("26.10");
    expect(screen.queryByText(/Depuis le/)).not.toBeInTheDocument();
    expect(screen.getByText(/Patch 26\.10 · .* parties analysées/)).toBeInTheDocument();
  });

  it("pas de période dans l'onglet Duo", async () => {
    await open(mk());
    await userEvent.click(screen.getByRole("tab", { name: "Duo" }));
    expect(screen.queryByRole("group", { name: "Période" })).not.toBeInTheDocument();
  });
});
