import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { cachedBridge } from "../../bridge/cache";
import { sampleDraft, sampleMatch, sampleState } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import { fakeBridge } from "../../testing";
import { duelRecord, forgetDuels, readDuelNote, recordDuels, writeDuelNote } from "./duels";

const ME = "puuid-me";
const AHRI = 103;
const ZED = 238;
const YASUO = 157;

/** Partie de la Faille où ma voie est tenue en face par `foe`. */
function game(id: string, foe: number, win: boolean, over: Partial<MatchSummary> = {}): MatchSummary {
  const m = structuredClone(sampleMatch(0));
  const me = m.participants.find((p) => p.puuid === ME)!;
  for (const p of m.participants) p.role = null;
  me.role = "mid";
  me.win = win;
  const other = m.participants.find((p) => p.teamId !== me.teamId)!;
  other.role = "mid";
  other.championId = foe;
  return { ...m, matchId: id, queueId: 420, remake: false, ...over };
}

beforeEach(() => localStorage.clear());

describe("mes parties par adversaire", () => {
  it("compte chaque partie une fois, sans les annulées ni les autres modes", () => {
    recordDuels(ME, [game("a", ZED, true), game("b", ZED, false), game("c", YASUO, true)]);
    recordDuels(ME, [game("a", ZED, true), game("d", ZED, true), game("e", ZED, true, { remake: true }), game("f", ZED, true, { queueId: 450 })]);
    expect(duelRecord(ME, ZED)).toEqual({ wins: 2, losses: 1 });
    expect(duelRecord(ME, 1)).toBeNull();
    expect(duelRecord("autre", ZED)).toBeNull();
    forgetDuels(ME);
    expect(duelRecord(ME, ZED)).toBeNull();
  });

  it("un stockage abîmé ne casse rien", () => {
    localStorage.setItem(`hpl.duels.${ME}`, "[1");
    localStorage.setItem("hpl.duelNotes", "null");
    expect(duelRecord(ME, ZED)).toBeNull();
    expect(readDuelNote(AHRI, ZED)).toBe("");
  });

  it("se remplit avec les historiques lus, jamais ceux d'un autre joueur, sans demande en plus", async () => {
    const base = fakeBridge(sampleState());
    base.getHistory.mockImplementation((puuid) =>
      Promise.resolve({ puuid, start: 0, matches: [game("a", ZED, true)], hasMore: false, scores: [], average: null }),
    );
    const bridge = cachedBridge(base);
    await bridge.getHistory("puuid-ami", 0, null);
    await bridge.getHistory(ME, 0, null);
    await waitFor(() => expect(duelRecord(ME, ZED)).toEqual({ wins: 1, losses: 0 }));
    expect(Object.keys(localStorage).filter((k) => k.startsWith("hpl.duels."))).toEqual([`hpl.duels.${ME}`]);
    expect(base.getHistory).toHaveBeenCalledTimes(2);
  });
});

describe("à la sélection", () => {
  const enemies = [ZED, YASUO].map((championId) => ({ championId, role: null, me: false, hovering: false }));
  const start = async (foe = ZED) => {
    const bridge = fakeBridge(sampleState({ draft: sampleDraft({ enemies }), opponent: foe }));
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="selection" />
      </BridgeContext.Provider>,
    );
    await vi.waitFor(() => expect(document.querySelector(".sx-vs")).not.toBeNull());
    return bridge;
  };
  const recap = () => document.querySelector("button.sx-duel");
  const vs = () => document.querySelector<HTMLElement>(".sx-vs")!;

  it("rien sans partie ni note ; la première note s'écrit depuis « vs »", async () => {
    const bridge = await start();
    expect(recap()).toBeNull();
    await userEvent.click(vs());
    await userEvent.click(screen.getByRole("button", { name: /^Modifier la note sur / }));
    const field = screen.getByRole("textbox", { name: /^Ta note contre / });
    expect(field).toHaveFocus();
    await userEvent.type(field, "garde ton charme{Enter}");
    expect(recap()).toHaveTextContent("garde ton charme");
    expect(recap()).toHaveFocus();
    expect(readDuelNote(AHRI, ZED)).toBe("garde ton charme");
    expect(bridge.getHistory).not.toHaveBeenCalled();
  });

  it("victoires, défaites et note ; Échap rend l'ancienne, vider l'efface", async () => {
    recordDuels(ME, [game("a", ZED, true), game("b", ZED, false), game("c", ZED, true)]);
    writeDuelNote(AHRI, ZED, "calme");
    await start();
    await vi.waitFor(() => expect(recap()).toHaveTextContent("calme2 V1 D"));
    expect(recap()).toHaveAccessibleName(/victoires 2, défaites 1\. calme\. Modifier la note$/);
    await userEvent.click(recap()!);
    await userEvent.type(screen.getByRole("textbox"), " non{Escape}");
    expect(recap()).toHaveTextContent("calme2 V1 D");
    await userEvent.click(recap()!);
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.keyboard("{Enter}");
    expect(recap()!.textContent).toBe("2 V1 D");
    expect(localStorage.getItem("hpl.duelNotes")).toBe("{}");
  });

  it("l'adversaire change pendant la saisie : rien ne passe à l'autre duel", async () => {
    writeDuelNote(AHRI, ZED, "calme");
    const bridge = await start();
    await userEvent.click(recap()!);
    await userEvent.type(screen.getByRole("textbox"), " et patient");
    act(() => bridge.emit(sampleState({ draft: sampleDraft({ enemies }), opponent: YASUO })));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(recap()).toBeNull();
    expect(readDuelNote(AHRI, ZED)).toBe("calme et patient");
    await userEvent.click(vs());
    expect(within(screen.getByRole("group", { name: "Adversaire" })).getAllByRole("button")).toHaveLength(2);
  });
});
