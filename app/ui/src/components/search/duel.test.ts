import { describe, expect, it } from "vitest";
import { sampleCatalog } from "../../fixtures";
import { searchResults, type SearchResult } from "./rank";

const catalog = {
  ...sampleCatalog(),
  championNames: {
    1: "Yone",
    2: "Ahri",
    3: "Lee Sin",
    4: "Miss Fortune",
    5: "Dr. Mundo",
    6: "Maître Yi",
    7: "Kai'Sa",
    8: "Vi",
    9: "Viktor",
    10: "Xin Zhao",
    // Commence comme la fin de « Lee Sin » : ne doit pas en faire un duel.
    11: "Sinistre",
  },
};
const search = (query: string, friends: { gameName: string; tagLine: string }[] = []) =>
  searchResults({ query, catalog, recent: [], friends });
const duels = (query: string) =>
  search(query).flatMap((r: SearchResult) => (r.kind === "duel" ? [`${r.mine.name}>${r.theirs.name}`] : []));

describe("duel tapé dans la recherche", () => {
  it("garde l'ordre des deux champions, avec ou sans « vs »", () => {
    expect(duels("yone ahri")).toEqual(["Yone>Ahri"]);
    expect(duels("ahri yone")).toEqual(["Ahri>Yone"]);
    expect(duels("yone vs ahri")).toEqual(["Yone>Ahri"]);
    expect(duels("Yone VS. Ahri")).toEqual(["Yone>Ahri"]);
    expect(duels("yone contre ahri")).toEqual(["Yone>Ahri"]);
  });

  it("noms composés, ponctuation et accents", () => {
    expect(duels("lee sin miss fortune")).toEqual(["Lee Sin>Miss Fortune"]);
    expect(duels("dr mundo vs maitre yi")).toEqual(["Dr. Mundo>Maître Yi"]);
    expect(duels("xin zhao kaisa")).toEqual(["Xin Zhao>Kai'Sa"]);
    expect(duels("vi viktor")).toEqual(["Vi>Viktor"]);
  });

  it("un seul champion, un Riot ID, deux fois le même ou des bouts trop courts : pas de duel", () => {
    for (const q of ["miss fortune", "lee sin", "maitre yi", "yone#EUW", "yone yone", "y a", "yone vs", "vs ahri", "yone ahri zz"]) {
      expect(duels(q), q).toEqual([]);
    }
  });

  it("un ami ou un joueur récent du même texte reste devant", () => {
    const all = search("yone ahri", [{ gameName: "Yone Ahri", tagLine: "EUW" }]);
    expect(all.map((r) => r.kind)).toEqual(["player", "duel"]);
    expect(search("yone ahri")[0]!.kind).toBe("duel");
  });
});
