import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleCatalog } from "../../fixtures";
import type { Friend } from "../../generated/Friend";
import type { RankedEntry } from "../../generated/RankedEntry";
import { fakeBridge } from "../../testing";
import Friends from "./Friends";
import { writeSnapshot } from "./friends-data";
import { rankFriends } from "./ranking";

const friend = (name: string): Friend => ({ puuid: `p-${name}`, riotId: { gameName: name, tagLine: "EUW" }, profileIconId: 1, addedAtMs: 0 });
const entry = (tier: string, division: string, lp: number, queue: "solo" | "flex" = "solo"): RankedEntry => ({ queue, tier, division, lp, wins: 1, losses: 1 });
const line = (r: { position: number | null; friend: Friend }) => `${r.position ?? "-"} ${r.friend.riotId.gameName}`;

describe("classement des amis par rang officiel (J4-12)", () => {
  it("palier, puis division, puis LP ; à égalité même place ; non classés puis non lus à la fin", () => {
    const known = new Map<string, RankedEntry | null>([
      ["p-Or4", entry("GOLD", "IV", 90)],
      ["p-Or1", entry("GOLD", "I", 5)],
      ["p-Diamant", entry("DIAMOND", "IV", 0)],
      ["p-Bis", entry("GOLD", "I", 5)],
      ["p-Sans", null],
      ["p-Maitre", entry("MASTER", "I", 900)],
      ["p-GrandMaitre", entry("GRANDMASTER", "I", 10)],
      ["p-Flex", entry("CHALLENGER", "I", 2000, "flex")],
    ]);
    const list = ["Or4", "NonLu", "Or1", "Diamant", "Bis", "Sans", "Maitre", "GrandMaitre", "Flex"].map(friend);
    const rows = rankFriends(list, (f) => (known.has(f.puuid) ? known.get(f.puuid)! : undefined));
    expect(rows.map(line)).toEqual([
      "1 GrandMaitre",
      "2 Maitre",
      "3 Diamant",
      "4 Bis",
      "4 Or1",
      "6 Or4",
      // Un rang flex ne se compare pas à un rang solo/duo.
      "- Flex",
      "- Sans",
      "- NonLu",
    ]);
  });

  describe("à l'écran", () => {
    beforeEach(() => localStorage.clear());

    it("lit les profils déjà gardés, sans aucun appel de plus", async () => {
      const bridge = fakeBridge(null);
      const friends = ["Ami1", "Ami2", "Ami3"].map(friend);
      bridge.listFriends.mockResolvedValue(friends);
      writeSnapshot("p-Ami1", { rank: entry("SILVER", "II", 40), lastGame: null, checkedAtMs: Date.now() });
      writeSnapshot("p-Ami2", { rank: entry("PLATINUM", "III", 12), lastGame: null, checkedAtMs: Date.now() });
      writeSnapshot("p-Ami3", { rank: null, lastGame: null, checkedAtMs: Date.now() });
      bridge.getFriendGame.mockRejectedValue("not_found");
      render(
        <BridgeContext.Provider value={bridge}>
          <Friends catalog={sampleCatalog()} onSearch={vi.fn()} onNavigate={vi.fn()} />
        </BridgeContext.Provider>,
      );
      const table = await screen.findByRole("list", { name: "Classement des amis suivis en solo/duo" });
      const rows = within(table).getAllByRole("listitem").map((r) => r.textContent);
      expect(rows[0]).toMatch(/^1.*Ami2.*Platine III · 12 LP/);
      expect(rows[1]).toMatch(/^2.*Ami1.*Argent II · 40 LP/);
      expect(rows[2]).toMatch(/Ami3.*Non classé/);
      expect(bridge.getProfile).not.toHaveBeenCalled();
    });

    it("un seul ami : pas de classement", async () => {
      const bridge = fakeBridge(null);
      bridge.listFriends.mockResolvedValue([friend("Seul")]);
      render(
        <BridgeContext.Provider value={bridge}>
          <Friends catalog={sampleCatalog()} onSearch={vi.fn()} onNavigate={vi.fn()} />
        </BridgeContext.Provider>,
      );
      await screen.findByRole("list", { name: /Amis suivis|Liste/ });
      expect(screen.queryByRole("list", { name: /Classement des amis/ })).toBeNull();
    });
  });
});
