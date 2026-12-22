import { describe, expect, it } from "vitest";
import { sampleCatalog, sampleCollection } from "../../fixtures";
import { groupItems, items, loadingArt, sortItems } from "./format";

const base = "https://ddragon.leagueoflegends.com/cdn/img/champion/loading";

describe("visuel vertical d'un skin", () => {
  it("vient de Data Dragon : clé du champion et numéro du skin", () => {
    expect(loadingArt(sampleCatalog(), 103, 103014)).toBe(`${base}/Ahri_14.jpg`);
    expect(loadingArt(sampleCatalog(), 62, 62000)).toBe(`${base}/MonkeyKing_0.jpg`);
  });

  it("connaît l'exception de casse de Fiddlesticks", () => {
    const catalog = sampleCatalog();
    catalog.championImages[9] = "https://ddragon.leagueoflegends.com/cdn/26.24.1/img/champion/Fiddlesticks.png";
    expect(loadingArt(catalog, 9, 9001)).toBe(`${base}/FiddleSticks_1.jpg`);
  });

  it("n'invente pas d'adresse sans catalogue ou avec un numéro incohérent", () => {
    expect(loadingArt(null, 103, 103001)).toBeUndefined();
    expect(loadingArt(sampleCatalog(), 4242, 4242001)).toBeUndefined();
    expect(loadingArt(sampleCatalog(), 103, 1001)).toBeUndefined();
  });
});

const skins = () => items(sampleCollection(), "skins", sampleCatalog());
const names = (l: { name: string }[]) => l.map((i) => i.name);

describe("tri et groupes", () => {
  it("trie par date, les inconnues toujours à la fin dans les deux sens", () => {
    expect(names(sortItems(skins(), "acquired", "desc"))).toEqual(["Jinx givrée", "Ahri des prés", "Ahri d'argent", "Évelynn d'été"]);
    expect(names(sortItems(skins(), "acquired", "asc"))).toEqual(["Ahri des prés", "Jinx givrée", "Ahri d'argent", "Évelynn d'été"]);
  });

  it("trie par prix et par rareté", () => {
    expect(names(sortItems(skins(), "price", "desc"))).toEqual(["Ahri d'argent", "Ahri des prés", "Évelynn d'été", "Jinx givrée"]);
    expect(names(sortItems(skins(), "rarity", "asc"))[0]).toBe("Jinx givrée");
  });

  it("groupe par année d'acquisition, puis les non possédés", () => {
    const groups = groupItems(sortItems(skins(), "acquired", "desc"), "year", "desc");
    expect(groups.map((g) => [g.title, g.owned, g.items.length])).toEqual([
      ["Acquis en 2026", 1, 1],
      ["Acquis en 2025", 1, 1],
      ["Non possédés", 0, 2],
    ]);
    expect(groupItems(skins(), "year", "asc")[0]!.title).toBe("Acquis en 2025");
  });

  it("groupe par série, champion ou rareté avec possédés / total", () => {
    expect(groupItems(skins(), "line", "asc").map((g) => `${g.title} ${g.owned}/${g.items.length}`)).toEqual([
      "Argent 0/1",
      "Hiver 1/1",
      "Prairies 1/2",
    ]);
    expect(groupItems(skins(), "rarity", "asc").map((g) => g.title)).toEqual(["Standard", "Épique", "Légendaire"]);
    expect(groupItems(skins(), "none", "asc")).toHaveLength(1);
  });
});
