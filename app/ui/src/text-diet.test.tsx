// Peu de texte à l'écran : pas de sous-titre de page, les explications vivent en info-bulle.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState } from "./fixtures";
import { t } from "./i18n";
import { fakeBridge, openScreen } from "./testing";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

async function open(tab: string) {
  render(
    <BridgeContext.Provider value={fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }))}>
      <App />
    </BridgeContext.Provider>,
  );
  // Les Réglages sont derrière la roue, à droite.
  if (tab === t("tab.settings")) await userEvent.click(await screen.findByRole("button", { name: tab }));
  else await openScreen(tab);
}

describe("écrans sans texte de trop", () => {
  it.each([t("scene.home"), t("scene.tierlist"), t("tab.history"), t("tab.settings")])("%s : aucun sous-titre sous le titre", async (tab) => {
    await open(tab);
    const title = await screen.findByRole("heading", { level: 1 });
    expect(title.nextElementSibling?.matches("p:not(.hm-tag)") ?? false).toBe(false);
    expect(document.querySelector(".dash-top > p")).toBeNull();
  });

  it("Réglages : l'aide est lue mais pas affichée, et sort en info-bulle", async () => {
    await open(t("tab.settings"));
    const help = await screen.findByText(t("settings.startupHelp"));
    expect(help).toHaveClass("sr-only");
    expect(help.closest("[data-tip]")).toHaveAttribute("data-tip", t("settings.startupHelp"));
  });

  it("Réglages : ce qui touche à la vie privée reste en clair", async () => {
    await open(t("tab.settings"));
    await userEvent.click(await screen.findByRole("button", { name: t("settings.page.help") }));
    expect(screen.getByText(t("settings.sendErrorsHelp"))).not.toHaveClass("sr-only");
    expect(screen.getByText(t("settings.resetHelp"))).not.toHaveClass("sr-only");
  });
});
