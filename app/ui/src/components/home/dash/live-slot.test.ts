import { describe, expect, it } from "vitest";
import { sampleLiveGame } from "../../../fixtures";
import { liveSlide } from "./live-slot";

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
