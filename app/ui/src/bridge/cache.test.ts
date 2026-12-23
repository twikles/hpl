import { beforeEach, describe, expect, it } from "vitest";
import { sampleSettings, sampleState, sampleTierlist } from "../fixtures";
import { fakeBridge } from "../testing";
import { cachedBridge } from "./cache";

const KEY = "cle-tres-secrete";
const setup = (server = "https://a.example") => {
  const base = fakeBridge(sampleState(), sampleSettings({ serverUrl: server, accessKey: KEY }));
  base.getTierlist.mockResolvedValue(sampleTierlist());
  let now = 1_000_000;
  const make = () => cachedBridge(base, localStorage, () => now);
  return { base, make, later: (ms: number) => (now += ms) };
};
const tiers = ["mid", "DIAMOND", null, null] as const;

describe("réponses du serveur gardées", () => {
  beforeEach(() => localStorage.clear());

  it("deux demandes en même temps n'en font qu'une", async () => {
    const { base, make } = setup();
    const bridge = make();
    const [a, b] = await Promise.all([bridge.getTierlist(...tiers), bridge.getTierlist(...tiers)]);
    expect(a).toEqual(b);
    expect(base.getTierlist).toHaveBeenCalledTimes(1);
  });

  it("une réponse récente n'est pas redemandée, une ancienne l'est", async () => {
    const { base, make, later } = setup();
    const bridge = make();
    await bridge.getTierlist(...tiers);
    await bridge.getTierlist(...tiers);
    expect(base.getTierlist).toHaveBeenCalledTimes(1);
    later(6 * 60_000);
    await bridge.getTierlist(...tiers);
    expect(base.getTierlist).toHaveBeenCalledTimes(2);
  });

  it("au redémarrage, la dernière réponse se lit tout de suite", async () => {
    const { make } = setup();
    await make().getTierlist(...tiers);
    const again = make();
    expect(again.peek?.("getTierlist", ...tiers)).toEqual(sampleTierlist());
    expect(again.peek?.("getTierlist", "top", "DIAMOND", null, null)).toBeUndefined();
  });

  it("changer de région ne montre pas les réponses de l'autre", async () => {
    const { base, make } = setup();
    const bridge = make();
    await bridge.getTierlist(...tiers);
    const kr = sampleSettings({ serverUrl: "https://a.example", accessKey: KEY, region: "kr" });
    base.getSettings.mockResolvedValue(kr);
    await bridge.setSettings(kr);
    expect(bridge.peek?.("getTierlist", ...tiers)).toBeUndefined();
    await bridge.getTierlist(...tiers);
    expect(base.getTierlist).toHaveBeenCalledTimes(2);
  });

  it("un autre serveur ne voit pas les réponses du premier", async () => {
    const { base, make } = setup();
    const bridge = make();
    await bridge.getTierlist(...tiers);
    const other = sampleSettings({ serverUrl: "https://b.example", accessKey: KEY });
    base.getSettings.mockResolvedValue(other);
    await bridge.setSettings(other);
    expect(bridge.peek?.("getTierlist", ...tiers)).toBeUndefined();
    await bridge.getTierlist(...tiers);
    expect(base.getTierlist).toHaveBeenCalledTimes(2);
  });

  it("ni la clé d'accès ni un mot de passe d'adresse ne sont écrits", async () => {
    const { make } = setup("https://moi:motdepasse@a.example");
    await make().getTierlist(...tiers);
    const all = Object.entries({ ...localStorage }).flat().join(" ");
    expect(all).not.toContain(KEY);
    expect(all).not.toContain("motdepasse");
  });

  it("un refus oublie la réponse gardée, une panne la laisse", async () => {
    const { base, make, later } = setup();
    const bridge = make();
    await bridge.getTierlist(...tiers);
    later(6 * 60_000);
    base.getTierlist.mockRejectedValueOnce("unreachable");
    await expect(bridge.getTierlist(...tiers)).rejects.toBe("unreachable");
    expect(bridge.peek?.("getTierlist", ...tiers)).toBeDefined();
    base.getTierlist.mockRejectedValueOnce("unauthorized");
    await expect(bridge.getTierlist(...tiers)).rejects.toBe("unauthorized");
    expect(bridge.peek?.("getTierlist", ...tiers)).toBeUndefined();
  });

  it("effacer les données vide le cache, y compris une réponse en route", async () => {
    const { base, make } = setup();
    const bridge = make();
    await bridge.getTierlist(...tiers);
    let answer: (v: ReturnType<typeof sampleTierlist>) => void = () => {};
    base.getTierlist.mockReturnValueOnce(new Promise((done) => (answer = done)));
    const late = bridge.getTierlist("top", "DIAMOND", null, null);
    await Promise.resolve();
    await bridge.resetLocalData();
    answer(sampleTierlist());
    await late;
    expect(bridge.peek?.("getTierlist", ...tiers)).toBeUndefined();
    expect(bridge.peek?.("getTierlist", "top", "DIAMOND", null, null)).toBeUndefined();
  });

  it("la place prise est bornée : les plus anciennes partent", async () => {
    const { base, make, later } = setup();
    const bridge = make();
    for (let i = 0; i < 80; i++) {
      later(1);
      await bridge.getTierlist(null, `T${i}`, null, null);
    }
    expect(bridge.peek?.("getTierlist", null, "T0", null, null)).toBeUndefined();
    expect(bridge.peek?.("getTierlist", null, "T79", null, null)).toBeDefined();
    base.getTierlist.mockResolvedValue(sampleTierlist({ patch: "x".repeat(500_000) }));
    await bridge.getTierlist(null, "GROS", null, null);
    expect(bridge.peek?.("getTierlist", null, "GROS", null, null)).toBeUndefined();
  });

  it("le direct n'est jamais gardé", async () => {
    const { base, make } = setup();
    const bridge = make();
    base.getLiveGame.mockRejectedValue("not_found");
    await expect(bridge.getLiveGame("p")).rejects.toBe("not_found");
    await expect(bridge.getLiveGame("p")).rejects.toBe("not_found");
    expect(base.getLiveGame).toHaveBeenCalledTimes(2);
  });
});
