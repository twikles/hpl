import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Sheet from "./components/champion/Sheet";
import { sampleCatalog } from "./fixtures";

describe("fiche champion", () => {
  const catalog = {
    ...sampleCatalog(),
    championStats: {
      103: { hp: 590, hpPerLevel: 104, mp: 418, mpPerLevel: 25, armor: 21, armorPerLevel: 4.7, magicResist: 30, magicResistPerLevel: 1.3, attackDamage: 53, attackDamagePerLevel: 3, attackSpeed: 0.668, attackSpeedPerLevel: 2.2, moveSpeed: 330, range: 550, tags: ["Mage", "Assassin"], resource: "Mana" },
    },
  };

  it("statistiques au niveau 1 et 18, rôles traduits", () => {
    render(<Sheet championId={103} catalog={catalog} />);
    const card = screen.getByRole("region", { name: "Fiche" });
    expect(card).toHaveTextContent("Mage · Assassin · Mana");
    const hp = within(card).getByRole("row", { name: /PV/ });
    expect(hp).toHaveTextContent("590");
    expect(hp).toHaveTextContent(/2\s358/);
  });

  it("sans statistiques connues : rien", () => {
    const { container } = render(<Sheet championId={1} catalog={catalog} />);
    expect(container).toBeEmptyDOMElement();
  });
});
