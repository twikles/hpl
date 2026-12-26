import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleDamageMix, sampleDraft, sampleSettings, sampleState } from "../fixtures";
import type { DraftPick } from "../generated/DraftPick";
import { fakeBridge, type FakeBridge } from "../testing";
import { damageShares, type Mixes } from "./DamageMix";

const seat = (championId: number, over: Partial<DraftPick> = {}): DraftPick => ({ ...sampleDraft().allies[0]!, championId, ...over });
const mixes = (...rows: [number, number, number, number][]): Mixes => new Map(rows.map(([championId, physical, magic, raw]) => [championId, { championId, physical, magic, raw }]));

describe("damageShares", () => {
  it("pèse chaque champion par ses dégâts et fait toujours 100", () => {
    expect(damageShares([seat(1), seat(2)], mixes([1, 9000, 0, 0], [2, 0, 3000, 0]))).toEqual([0.75, 0.25, 0]);
    expect(damageShares([seat(1)], mixes([1, 995, 995, 10]))!.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it("rien sans champion verrouillé, ni quand l'un d'eux manque de parties", () => {
    const known = mixes([1, 9000, 0, 0]);
    expect(damageShares([seat(0), seat(1, { hovering: true })], known)).toBeNull();
    expect(damageShares([seat(1), seat(2)], known)).toBeNull();
  });
});

describe("Sélection : types de dégâts", () => {
  const open = async (prepare: (b: FakeBridge) => void) => {
    const draft = sampleDraft({ phase: "BAN_PICK" });
    draft.allies = draft.allies.map((p, i) => (i === 0 ? p : { ...p, championId: 0 }));
    draft.enemies = draft.enemies.map((p) => ({ ...p, championId: 0 }));
    const bridge = fakeBridge(sampleState({ selection: null, stats: null, labels: null, draft }), sampleSettings());
    prepare(bridge);
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="selection" />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("list", { name: "Ton équipe" });
    await vi.waitFor(() => expect(bridge.getDamageMix).toHaveBeenCalledTimes(1));
    await act(async () => {});
  };

  it("dès le premier champion, une ligne par équipe", async () => {
    await open((b) => b.getDamageMix.mockResolvedValue(sampleDamageMix()));
    expect(screen.getByText(/92\s% physiques, 5\s% magiques, 3\s% bruts/)).toBeInTheDocument();
    expect(screen.getByText(/aucun champion choisi/)).toBeInTheDocument();
    expect(document.querySelector(".mix > p:last-child")!.textContent!.replace(/\s/g, "")).toBe("AD92%AP5%Brut3%");
  });

  it("champion trop peu joué : aucun chiffre", async () => {
    await open((b) => b.getDamageMix.mockResolvedValue({ champions: [{ championId: 1, physical: 1, magic: 1, raw: 1 }] }));
    expect(screen.getByText(/pas encore assez de parties/)).toBeInTheDocument();
    expect(document.querySelector(".mix")).not.toHaveTextContent("%");
  });

  it.each([
    ["ancien", (b: FakeBridge) => b.getDamageMix.mockRejectedValue("not_found")],
    ["encore vide", (b: FakeBridge) => b.getDamageMix.mockResolvedValue({ champions: [] })],
  ])("serveur %s : rien du tout", async (_, prepare) => {
    await open(prepare);
    expect(document.querySelector(".mix")).toBeNull();
  });
});
