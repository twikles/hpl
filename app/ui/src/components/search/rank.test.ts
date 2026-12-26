import { describe, expect, it } from "vitest";
import { ladderEntry, sampleCatalog } from "../../fixtures";
import { CHAMPION_LIMIT, searchResults, type SearchResult } from "./rank";

const catalog = {
  ...sampleCatalog(),
  championNames: {
    1: "Annie",
    2: "Kai'Sa",
    3: "Xayah",
    4: "Séraphine",
    5: "Sejuani",
    6: "Maître Yi",
    7: "Dr. Mundo",
    8: "Kayn",
    9: "Akali",
  },
};

const label = (r: SearchResult) =>
  r.kind === "champion" ? r.name : r.kind === "duel" ? `${r.mine.name} vs ${r.theirs.name}` : `${r.source}:${r.id.gameName}#${r.id.tagLine}`;
const names = (query: string, more: Partial<Parameters<typeof searchResults>[0]> = {}) =>
  searchResults({ query, catalog, recent: [], ...more }).map(label);

describe("champions", () => {
  it("ignores accents, case, spaces and punctuation", () => {
    expect(names("seraph")).toEqual(["Séraphine"]);
    expect(names("SÉRAPH")).toEqual(["Séraphine"]);
    expect(names("kaisa")).toEqual(["Kai'Sa"]);
    expect(names("drmundo")).toEqual(["Dr. Mundo"]);
    expect(names("maitreyi")).toEqual(["Maître Yi"]);
  });

  it("sorts exact, then prefix, then word prefix, then substring; ties alphabetically", () => {
    const sorted = { ...catalog, championNames: { 1: "Yi", 2: "Yone", 3: "Maître Yi", 4: "Ayi", 5: "Yiz" } };
    expect(searchResults({ query: "yi", catalog: sorted, recent: [] }).map(label)).toEqual(["Yi", "Yiz", "Maître Yi", "Ayi"]);
    expect(names("se")).toEqual(["Sejuani", "Séraphine"]);
  });

  it("is capped", () => {
    const many = { ...catalog, championNames: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, `Zed ${i}`])) };
    expect(searchResults({ query: "zed", catalog: many, recent: [] })).toHaveLength(CHAMPION_LIMIT);
  });

  it("lists no champion on an empty query or without a catalog", () => {
    expect(names("")).toEqual([]);
    expect(searchResults({ query: "ann", catalog: null, recent: [] })).toEqual([]);
  });
});

describe("joueurs", () => {
  const recent = [
    { gameName: "Annabelle", tagLine: "EUW" },
    { gameName: "Zoé", tagLine: "FR1" },
  ];
  const friends = [{ gameName: "Bruno", tagLine: "EUW" }, { gameName: "zoé", tagLine: "fr1" }];

  it("shows friends then recent searches on an empty query, without duplicates", () => {
    expect(names("", { recent, friends })).toEqual(["friend:Bruno#EUW", "friend:zoé#fr1", "recent:Annabelle#EUW"]);
  });

  it("offers a typed Riot ID first", () => {
    expect(names(" Nouveau Joueur#1234 ", { recent })).toEqual(["typed:Nouveau Joueur#1234"]);
  });

  it("does not offer the typed Riot ID twice when it is already known", () => {
    expect(names("zoé#fr1", { recent })).toEqual(["recent:Zoé#FR1"]);
    // Sans l'accent, c'est un autre Riot ID : on le propose, le proche reste affiché.
    expect(names("zoe#fr1", { recent })).toEqual(["typed:zoe#fr1", "recent:Zoé#FR1"]);
    expect(names("Zoé#FR1", { recent })).toEqual(["recent:Zoé#FR1"]);
  });

  it("un champion nommé passe devant, sauf pseudo exact ou Riot ID", () => {
    expect(names("ann", { recent })).toEqual(["Annie", "recent:Annabelle#EUW"]);
    expect(names("annabelle", { recent })[0]).toBe("recent:Annabelle#EUW");
    expect(names("Annabelle#EUW", { recent })[0]).toBe("recent:Annabelle#EUW");
  });

  it("offers nothing for an incomplete Riot ID", () => {
    expect(names("Nouveau#1")).toEqual([]);
  });
});

describe("joueurs classés (classement déjà sur le serveur)", () => {
  const ladder = [1, 2, 3, 4, 5, 6, 7, 8].map((r) => ladderEntry(r));

  it("viennent après les champions, avec leur rang, limités à 6", () => {
    const found = searchResults({ query: "joueur", catalog, recent: [], ladder });
    expect(found).toHaveLength(6);
    expect(found[0]).toMatchObject({ kind: "player", source: "ladder", entry: { rank: 1 } });
  });

  it("sans doublon avec un joueur récent, et rien sans saisie ni nom résolu", () => {
    const recent = [{ gameName: "Joueur1", tagLine: "EUW" }];
    expect(searchResults({ query: "joueur1", catalog, recent, ladder }).map((r) => r.kind === "player" && r.source)).toEqual(["recent"]);
    expect(searchResults({ query: "", catalog, recent: [], ladder })).toEqual([]);
    expect(searchResults({ query: "j", catalog, recent: [], ladder: [ladderEntry(1, { gameName: null })] }).filter((r) => r.kind === "player")).toEqual([]);
  });
});
