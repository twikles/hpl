import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleLiveGame, sampleMatch } from "../../../fixtures";
import type { Role } from "../../../generated/Role";
import { lastSlide, liveSlide } from "./live-slot";

// Participants 0 à 4 : top, jungle, mid (moi), adc, support ; 5 à 9 : les mêmes en face.
const match = () => sampleMatch(0, 1e12);
const roleOf = (roles: (Role | null)[]) => {
  const m = match();
  m.participants.forEach((p, i) => (p.role = roles[i % 5]!));
  return m;
};

describe("dernière partie à la une", () => {
  it("moi, mon jungler et l'adversaire de ma voie ; les autres en petit", () => {
    const m = match();
    const s = lastSlide(m, ME_PUUID)!;
    expect(s.lead.puuid).toBe(ME_PUUID);
    expect(s.ally!.puuid).toBe(m.participants[1]!.puuid);
    expect(s.foe!.puuid).toBe(m.participants[7]!.puuid);
    expect(s.allies).toHaveLength(3);
    expect(s.foes).toHaveLength(4);
    expect(s).toMatchObject({ kind: "last", key: m.matchId, win: true, at: m.gameCreation + m.durationS * 1000 });
  });
  it("jungler : le mid comme allié", () => {
    const m = match();
    m.participants[1]!.puuid = "autre";
    m.participants[2]!.role = "jungle";
    m.participants[1]!.role = "mid";
    expect(lastSlide(m, ME_PUUID)!.ally!.puuid).toBe("autre");
  });
  it("sans rôles (ARAM) : le premier coéquipier et le premier adversaire", () => {
    const m = roleOf([null, null, null, null, null]);
    const s = lastSlide(m, ME_PUUID)!;
    expect(s.ally!.puuid).toBe(m.participants[0]!.puuid);
    expect(s.foe!.puuid).toBe(m.participants[5]!.puuid);
  });
  it("partie sans moi : rien", () => {
    expect(lastSlide(match(), "personne")).toBeNull();
  });
});

describe("partie d'un ami à la une", () => {
  it("l'ami, un coéquipier et un adversaire, avec le début", () => {
    const g = sampleLiveGame();
    const me = g.participants[0]!;
    const s = liveSlide(g, me.puuid, { gameName: "Ami", tagLine: "EUW" })!;
    expect(s.lead).toMatchObject({ puuid: me.puuid, name: "Ami" });
    expect(s.ally).toBeDefined();
    expect(g.participants.find((p) => p.puuid === s.foe!.puuid)!.teamId).not.toBe(me.teamId);
    expect(s).toMatchObject({ kind: "live", at: g.startedAtMs, friend: { gameName: "Ami", tagLine: "EUW" } });
  });
  it("ami absent de la partie : rien", () => {
    expect(liveSlide(sampleLiveGame(), "personne", { gameName: "A", tagLine: "B" })).toBeNull();
  });
});
