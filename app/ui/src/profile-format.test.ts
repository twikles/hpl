import { sampleCatalog } from "./fixtures";
import { describe, expect, it } from "vitest";
import {
  championName,
  csPerMin,
  duration,
  kdaAverage,
  kdaRatio,
  ladder,
  ladderLabel,
  parseRiotId,
  profileErrorText,
  queueName,
  rankLabel,
  since,
  thousands,
} from "./profile-format";

describe("profil : mise en forme", () => {
  it("rank labels in French, without division at the top", () => {
    expect(rankLabel("GOLD", "II")).toBe("Or II");
    expect(rankLabel("EMERALD", "IV")).toBe("Émeraude IV");
    expect(rankLabel("GRANDMASTER", "I")).toBe("Grand maître");
  });

  it("ladder orders every division and the apex tiers", () => {
    const g4 = ladder({ tier: "GOLD", division: "IV", lp: 0 });
    expect(ladder({ tier: "GOLD", division: "III", lp: 0 })).toBe(g4 + 100);
    expect(ladder({ tier: "GOLD", division: "I", lp: 99 })).toBeLessThan(
      ladder({ tier: "PLATINUM", division: "IV", lp: 0 }),
    );
    expect(ladder({ tier: "CHALLENGER", division: "I", lp: 900 })).toBe(
      ladder({ tier: "MASTER", division: "I", lp: 900 }),
    );
    expect(ladderLabel(g4 + 200)).toBe("Or II");
    expect(ladderLabel(ladder({ tier: "MASTER", division: "I", lp: 0 }))).toBe("Maître");
    // Above Master the gridlines carry the LP, not a (wrong) tier name.
    expect(ladderLabel(ladder({ tier: "CHALLENGER", division: "I", lp: 400 }))).toBe("Maître + 400 LP");
    expect(ladderLabel(ladder({ tier: "GRANDMASTER", division: "I", lp: 200 }))).toBe("Maître + 200 LP");
  });

  it("queues, durations and elapsed time", () => {
    expect(queueName(420)).toBe("Classée solo/duo");
    expect(queueName(440)).toBe("Classée flexible");
    expect(queueName(123456)).toBe("Partie");
    expect(duration(1835)).toBe("30:35");
    expect(duration(65)).toBe("1:05");
    const now = Date.UTC(2026, 11, 18, 12);
    expect(since(now - 20_000, now)).toBe("à l'instant");
    expect(since(now - 5 * 60_000, now)).toBe("il y a 5 min");
    expect(since(now - 2 * 3600_000, now)).toBe("il y a 2 h");
    expect(since(now - 3 * 86_400_000, now)).toBe("il y a 3 j");
    expect(since(Date.UTC(2026, 10, 12, 12), now)).toBe("12 nov.");
    // Une autre année se dit, sinon « 9 janv. » paraît plus récent que « 20 nov. ».
    expect(since(Date.UTC(2025, 0, 9, 12), now)).toBe("9 janv. 2025");
  });

  it("KDA, CS per minute and thousands", () => {
    expect(kdaRatio(9, 3, 8)).toBe("5,67");
    expect(kdaRatio(4, 0, 2)).toBe("Parfait");
    expect(kdaAverage(62, 28, 71, 8)).toBe("7,8 / 3,5 / 8,9");
    expect(csPerMin(165, 1835)).toBe("5,4");
    expect(thousands(14320)).toBe("14,3\u00a0k");
    expect(thousands(950)).toBe("950");
  });

  it("parses Riot IDs like the server", () => {
    expect(parseRiotId(" Le Héros#EUW ")).toEqual({
      gameName: "Le Héros",
      tagLine: "EUW",
    });
    for (const bad of ["", "Nom", "ab#EUW", "Nom#E", "Nom#TOOLONG", "#EUW"]) expect(parseRiotId(bad)).toBeNull();
  });

  it("error text and champion fallbacks", () => {
    expect(profileErrorText("not_found")).toBe("Aucun joueur avec ce Riot ID sur EUW.");
    expect(profileErrorText(new Error("x"))).toMatch(/serveur/);
    expect(championName(null, 62, "MonkeyKing")).toBe("Wukong");
    expect(championName(null, 103, "Ahri")).toBe("Ahri");
  });
});

describe("messages d'erreur", () => {
  it("timeout and Riot outage have their own French messages", async () => {
    const { profileErrorText } = await import("./profile-format");
    expect(profileErrorText("timeout")).toBe("Riot met du temps à répondre, réessaie dans un instant.");
    expect(profileErrorText("riot_unavailable")).toContain("API Riot");
    expect(profileErrorText("riot_unavailable")).not.toContain("mettre à jour");
    expect(profileErrorText("unreachable")).toContain("injoignable");
  });
});

describe("championName", () => {
  it("n'affiche pas d'identifiant brut tant que le catalogue n'est pas là", () => {
    expect(championName(null, 103, "")).toBe("…");
    expect(championName({ ...sampleCatalog(), version: "" , championNames: {} }, 103, "")).toBe("…");
    expect(championName(sampleCatalog(), 999_999, "")).toBe("Champion inconnu");
  });
});
