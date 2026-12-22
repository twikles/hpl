import { beforeEach, describe, expect, it } from "vitest";
import { addRecent, readRecent, RECENT_MAX } from "./recent";

const id = (gameName: string) => ({ gameName, tagLine: "EUW" });

describe("recherches récentes", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the latest first, without case duplicates, capped", () => {
    addRecent(id("Aaa"));
    addRecent(id("Bbb"));
    addRecent(id("aaa"));
    expect(readRecent()).toEqual([id("aaa"), id("Bbb")]);
    for (let i = 0; i < RECENT_MAX + 3; i++) addRecent(id(`P${i}xx`));
    expect(readRecent()).toHaveLength(RECENT_MAX);
    expect(readRecent()[0]).toEqual(id(`P${RECENT_MAX + 2}xx`));
  });

  it("survives a corrupt or foreign stored value", () => {
    localStorage.setItem("hpl.recentPlayers", "{pas du json");
    expect(readRecent()).toEqual([]);
    localStorage.setItem("hpl.recentPlayers", JSON.stringify([null, 3, { gameName: "Ok" }, id("Bon")]));
    expect(readRecent()).toEqual([id("Bon")]);
    localStorage.setItem("hpl.recentPlayers", JSON.stringify({ a: 1 }));
    expect(readRecent()).toEqual([]);
  });
});
