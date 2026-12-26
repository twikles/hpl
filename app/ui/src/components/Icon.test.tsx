import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleState } from "../fixtures";
import { TABS } from "../tabs";
import { fakeBridge, navItem } from "../testing";
import Icon from "./Icon";
import RoleIcon from "./tierlist/RoleIcon";

/** Une icône du jeu : SVG décoratif, grille 24, trait 1,75, couleur du texte. */
function expectIcon(box: Element | null) {
  const svg = box?.querySelector("svg");
  expect(svg).toHaveAttribute("viewBox", "0 0 24 24");
  expect(svg).toHaveAttribute("stroke", "currentColor");
  expect(svg).toHaveAttribute("stroke-width", "1.75");
  expect(svg).toHaveAttribute("aria-hidden", "true");
  expect(svg?.querySelector("path, circle, rect")).not.toBeNull();
  expect(box?.textContent).toBe("");
}

/** Une icône de menu ou de titre : silhouette pleine, couleur du texte, sans contour. */
function expectSolid(box: Element | null, text = /^$/) {
  const svg = box?.querySelector("svg");
  expect(svg).toHaveAttribute("viewBox", "2 2 20 20");
  expect(svg).toHaveAttribute("fill", "currentColor");
  expect(svg).toHaveAttribute("stroke", "none");
  expect(svg).toHaveAttribute("aria-hidden", "true");
  expect(svg?.querySelector("path, circle, rect")).not.toBeNull();
  expect(box?.textContent).toMatch(text);
}

describe("icônes", () => {
  it("menu, barre du haut et en-tête de page : des SVG, les libellés restent", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    const { container } = render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab="tierlist" />
      </BridgeContext.Provider>,
    );
    await navItem("Classements");
    // Les écrans hors de la barre sont dans « Plus », chacun avec son dessin.
    const items = [...container.querySelectorAll(".kn-menu button")];
    expect(items.length + container.querySelectorAll("nav > .kn-tab").length).toBeGreaterThanOrEqual(TABS.filter((d) => !("hidden" in d)).length);
    items.forEach((item) => expectSolid(item, /\S/));
    for (const name of ["Écran précédent", "Écran suivant", "Recharger l'écran"]) expectIcon(screen.getByRole("button", { name }));
    expect(container.querySelector(".kn-more > button svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("chaque onglet et chaque voie a son dessin", () => {
    const drawn = (node: React.ReactElement) => render(node).container.querySelector("svg")!.innerHTML;
    const tabs = TABS.map((d) => drawn(<Icon name={d.icon} />));
    expect(new Set(tabs).size).toBe(TABS.length);
    // Les voies portent les icônes de poste de Riot ; « toutes » reste un SVG du jeu.
    expectIcon(render(<RoleIcon role={null} />).container);
    const roles = (["top", "jungle", "mid", "adc", "support"] as const).map((r) => {
      const img = render(<RoleIcon role={r} />).container.querySelector("img")!;
      expect(img).toHaveAttribute("alt", "");
      return img.getAttribute("src");
    });
    expect(new Set(roles).size).toBe(5);
  });
});
