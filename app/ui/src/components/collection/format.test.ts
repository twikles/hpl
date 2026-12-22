import { describe, expect, it } from "vitest";
import { sampleCatalog } from "../../fixtures";
import { skinTile } from "./format";

const base = "https://ddragon.leagueoflegends.com/cdn/img/champion/tiles";

describe("vignette d'un skin", () => {
  it("vient de Data Dragon : clé du champion et numéro du skin", () => {
    expect(skinTile(sampleCatalog(), 103, 103014)).toBe(`${base}/Ahri_14.jpg`);
    expect(skinTile(sampleCatalog(), 62, 62001)).toBe(`${base}/MonkeyKing_1.jpg`);
  });

  it("connaît l'exception de casse de Fiddlesticks", () => {
    const catalog = sampleCatalog();
    catalog.championImages[9] = "https://ddragon.leagueoflegends.com/cdn/26.24.1/img/champion/Fiddlesticks.png";
    expect(skinTile(catalog, 9, 9001)).toBe(`${base}/FiddleSticks_1.jpg`);
  });

  it("n'invente pas d'adresse sans catalogue ou avec un numéro incohérent", () => {
    expect(skinTile(null, 103, 103001)).toBeUndefined();
    expect(skinTile(sampleCatalog(), 4242, 4242001)).toBeUndefined();
    expect(skinTile(sampleCatalog(), 103, 1001)).toBeUndefined();
  });
});
