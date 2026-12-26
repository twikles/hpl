import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AccountsContext, type Accounts } from "./account";
import { BridgeContext } from "./bridge";
import { usePlayerHistory } from "./components/profile/usePlayerHistory";
import { friendsMemory, refreshFriends } from "./components/home/friends-data";
import { sampleHistory, sampleState } from "./fixtures";
import { signClass, signed } from "./format";
import type { Friend } from "./generated/Friend";
import type { MatchSummary } from "./generated/MatchSummary";
import { fakeBridge } from "./testing";

const match = (matchId: string, gameCreation: number) => ({ matchId, gameCreation, durationS: 1800, participants: [] }) as unknown as MatchSummary;
const page = (matches: MatchSummary[]) => ({ ...sampleHistory(0, "p"), matches, scores: [], hasMore: true });
const friend = (puuid: string, region?: Friend["region"]): Friend => ({ puuid, riotId: { gameName: puuid, tagLine: "T" }, profileIconId: 1, addedAtMs: 1, ...(region && { region }) });

describe("après une partie", () => {
  it("la première page est ajoutée sans vider la liste", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getHistory.mockResolvedValueOnce(page([match("a", 1)]));
    let played = 0;
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(BridgeContext.Provider, { value: bridge }, createElement(AccountsContext.Provider, { value: { played } as Accounts }, children));
    const { result, rerender } = renderHook(() => usePlayerHistory("p"), { wrapper });
    await waitFor(() => expect(result.current.matches).toHaveLength(1));
    let answer!: (page: Awaited<ReturnType<typeof bridge.getHistory>>) => void;
    bridge.getHistory.mockReturnValueOnce(new Promise((r) => (answer = r)));
    played = 1;
    rerender();
    expect(result.current.matches).toHaveLength(1);
    expect(result.current.loading).toBe(false);
    await act(async () => answer(page([match("b", 2), match("a", 1)])));
    expect(result.current.matches.map((m) => m.matchId)).toEqual(["b", "a"]);
  });
});

describe("ami d'une autre région", () => {
  it("n'est ni interrogé ni déclaré introuvable", async () => {
    const bridge = fakeBridge(sampleState());
    const getSettings = bridge.getSettings;
    bridge.getSettings = vi.fn(async () => ({ ...(await getSettings()), region: "kr" as const }));
    bridge.getProfile.mockRejectedValue("not_found");
    await refreshFriends(bridge, [friend("euw-friend", "euw"), friend("legacy")], () => false, () => {});
    expect(bridge.getFriendGame.mock.calls).toEqual([["legacy"]]);
    expect(bridge.getProfile.mock.calls).toEqual([["legacy", "T"]]);
    expect([...friendsMemory(bridge).missing]).toEqual([]);
  });
});

describe("écart de LP", () => {
  it("zéro est neutre", () => {
    expect([signed(18), signed(-3), signed(0), signed(-0)]).toEqual(["+18", "\u22123", "\u00b10", "\u00b10"]);
    expect(signClass(0, "up", "down")).toBeUndefined();
  });
});
