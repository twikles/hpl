import { describe, expect, it } from "vitest";
import { sampleCatalog } from "./fixtures";
import { nameOr } from "./format";
import { championName } from "./profile-format";

describe("id inconnu : jamais « # » suivi d'un numéro", () => {
  it("donne un libellé générique", () => {
    expect(nameOr({}, 8112)).toBe("Inconnu");
    expect(championName({ ...sampleCatalog(), championNames: {} }, 9999, "")).toBe("Champion inconnu");
  });

  it("garde la clé Data Dragon quand on l'a, et attend le catalogue sinon", () => {
    expect(championName({ ...sampleCatalog(), championNames: {} }, 9999, "Ahri")).toBe("Ahri");
    expect(championName(null, 9999, "")).toBe("…");
  });
});
