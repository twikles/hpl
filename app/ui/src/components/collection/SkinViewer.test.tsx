import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, sampleCollection } from "../../fixtures";
import { fakeBridge } from "../../testing";
import Browser from "./Browser";

function show(view: "skins" | "champions" = "skins") {
  render(
    <BridgeContext.Provider value={fakeBridge(null)}>
      <Browser collection={sampleCollection()} catalog={sampleCatalog()} view={view} />
    </BridgeContext.Provider>,
  );
}
const names = () => [...document.querySelectorAll(".col-card strong")].map((s) => s.textContent!);
const dialog = () => screen.queryByRole("dialog");
const opener = (name: string) => screen.getByRole("button", { name: `Voir ${name}` });
const nav = (name: string) => screen.getByRole("button", { name });

describe("visionneuse de skins (J4-10)", () => {
  it("s'ouvre sur le skin cliqué avec sa grande illustration et sa position", async () => {
    show();
    const list = names();
    await userEvent.click(opener(list[1]!));
    expect(dialog()).toHaveAccessibleName(list[1]);
    expect(dialog()).toHaveTextContent(`2 sur ${list.length}`);
    expect(dialog()!.querySelector("img")!.getAttribute("src")).toMatch(/\/champion\/splash\/\w+_\d+\.jpg$/);
    expect(dialog()).toContainElement(document.activeElement as HTMLElement);
  });

  it("précédent et suivant, aux flèches aussi, s'arrêtent aux bornes", async () => {
    show();
    const list = names();
    await userEvent.click(opener(list[0]!));
    expect(nav("Skin précédent")).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{ArrowLeft}");
    expect(dialog()).toHaveAccessibleName(list[0]);
    for (let i = 1; i < list.length; i++) await userEvent.keyboard("{ArrowRight}");
    expect(dialog()).toHaveAccessibleName(list.at(-1));
    expect(nav("Skin suivant")).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(nav("Skin suivant"));
    expect(dialog()).toHaveAccessibleName(list.at(-1));
    await userEvent.click(nav("Skin précédent"));
    expect(dialog()).toHaveAccessibleName(list.at(-2));
  });

  it("Échap ferme et rend le focus à la carte ; Tab reste dedans", async () => {
    show();
    const card = opener(names()[1]!);
    card.focus();
    await userEvent.keyboard("{Enter}");
    for (let i = 0; i < 5; i++) {
      await userEvent.tab();
      expect(dialog()).toContainElement(document.activeElement as HTMLElement);
    }
    await userEvent.keyboard("{Escape}");
    expect(dialog()).toBeNull();
    expect(card).toHaveFocus();
  });

  it("image absente : repli, jamais d'image cassée", async () => {
    show();
    await userEvent.click(opener(names()[0]!));
    const first = dialog()!.querySelector("img")!;
    first.dispatchEvent(new Event("error"));
    expect((await screen.findByRole("dialog")).querySelector("img")!.getAttribute("src")).not.toMatch(/splash/);
  });

  it("les champions ne s'ouvrent pas", () => {
    show("champions");
    expect(screen.queryByRole("button", { name: /^Voir / })).toBeNull();
  });
});
