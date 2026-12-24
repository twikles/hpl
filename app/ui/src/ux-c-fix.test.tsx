// L'ancien résultat gardé pendant un changement de filtre ne doit ni parler pour le
// nouveau (messages « vide »), ni griser d'autres chargements.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import Otps from "./components/ladder/Otps";
import RoleFilter from "./components/page/RoleFilter";
import { sampleChampionPlayers, sampleDuo, sampleLadder, sampleModeTierList, sampleState, sampleStudio, sampleTierlist } from "./fixtures";
import { t } from "./i18n";
import css from "./styles/meta.css?raw";
import { fakeBridge, type FakeBridge } from "./testing";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

const mk = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const never = () => new Promise<never>(() => {});

async function open(bridge: FakeBridge, tab: RegExp) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: tab }));
}

/** Choisit une option d'une liste dessinée. */
async function pick(list: RegExp | string, option: RegExp | string) {
  await userEvent.click(screen.getByRole("combobox", { name: list }));
  await userEvent.click(screen.getByRole("option", { name: option }));
}

describe("pendant la nouvelle demande, pas le « vide » de l'ancienne", () => {
  async function duo(bridge: FakeBridge) {
    await open(bridge, /Tier list/);
    await userEvent.click(await screen.findByRole("tab", { name: t("tierlist.tab.duo") }));
  }

  it("Duo : après une réponse sans paire", async () => {
    const bridge = mk();
    bridge.getDuo.mockResolvedValueOnce(sampleDuo({ pairs: [] })).mockImplementation(never);
    await duo(bridge);
    await screen.findByText(t("duo.empty"));
    await pick(t("duo.second"), "Support");
    expect(screen.queryByText(t("duo.empty"))).not.toBeInTheDocument();
    expect(screen.getByText(t("duo.loading"))).toBeInTheDocument();
  });

  it("Duo : « Réessayer » après une panne", async () => {
    const bridge = mk();
    bridge.getDuo.mockRejectedValueOnce("unreachable").mockImplementation(never);
    await duo(bridge);
    await userEvent.click(await screen.findByRole("button", { name: t("common.retry") }));
    expect(screen.queryByText(t("duo.empty"))).not.toBeInTheDocument();
    expect(screen.getByText(t("duo.loading"))).toBeInTheDocument();
  });

  it("Tier list", async () => {
    const bridge = mk();
    bridge.getTierlist.mockResolvedValue({ ...sampleTierlist(), entries: [] });
    await open(bridge, /Tier list/);
    await screen.findByText(t("tierlist.empty"));
    bridge.getTierlist.mockImplementation(never);
    await userEvent.click(screen.getByRole("button", { name: "7 j" }));
    expect(screen.queryByText(t("tierlist.empty"))).not.toBeInTheDocument();
  });

  it("Classement", async () => {
    const bridge = mk();
    bridge.getLeaderboard.mockResolvedValueOnce(sampleLadder({ podium: [], entries: [], total: 0 })).mockImplementation(never);
    await open(bridge, /Classement/);
    await screen.findByText(t("ladder.empty"));
    await userEvent.click(screen.getByRole("button", { name: t("ladder.queue.flex") }));
    expect(screen.queryByText(t("ladder.empty"))).not.toBeInTheDocument();
  });

  it("OTP : d'un champion à toute la liste", async () => {
    const bridge = mk();
    bridge.getChampionPlayers.mockResolvedValue(sampleChampionPlayers({ players: [], total: 0 }));
    bridge.getOtps.mockImplementation(never);
    const view = (only: number | null) => (
      <BridgeContext.Provider value={bridge}>
        <Otps catalog={null} only={only} query="" onQuery={() => {}} onOpen={() => {}} />
      </BridgeContext.Provider>
    );
    const { rerender } = render(view(103));
    const pending = /aucun joueur n'a encore/;
    await screen.findByText(pending);
    rerender(view(null));
    expect(screen.queryByText(pending)).not.toBeInTheDocument();
    expect(screen.queryByText(/collecte en cours/i)).not.toBeInTheDocument();
    expect(screen.getByText(t("common.loading"))).toBeInTheDocument();
  });

  it("Flex par voie", async () => {
    const bridge = mk();
    bridge.getModeTierList.mockResolvedValueOnce(sampleModeTierList({ mode: "flex", champions: [] })).mockImplementation(never);
    await open(bridge, /Tier list/);
    await userEvent.click(await screen.findByRole("tab", { name: "Flex" }));
    const pending = /collecte en cours/;
    await screen.findByText(pending);
    await userEvent.click(within(screen.getByRole("group", { name: t("tierlist.roles") })).getByRole("button", { name: "Jungle" }));
    expect(screen.queryByText(pending)).not.toBeInTheDocument();
  });

  it("Studio : changement de voie", async () => {
    const bridge = mk();
    bridge.getStudio.mockResolvedValue(sampleStudio({ rows: [] }));
    await open(bridge, /Studio/);
    await screen.findByText(t("studio.pending"));
    bridge.getStudio.mockImplementation(never);
    await userEvent.click(within(screen.getByRole("group", { name: t("tierlist.roles") })).getByRole("button", { name: "Jungle" }));
    expect(screen.queryByText(t("studio.pending"))).not.toBeInTheDocument();
  });
});

describe("résultat grisé", () => {
  it("ne grise pas les chargements d'autres écrans (profil)", () => {
    const skeleton = document.createElement("div");
    skeleton.setAttribute("aria-busy", "true");
    skeleton.setAttribute("role", "status");
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const dimming = rules.filter((m) => m[1]!.includes("aria-busy") && m[2]!.includes("opacity: 0.55"));
    expect(dimming.length).toBeGreaterThan(0);
    for (const [, selector] of dimming) {
      // La règle du classement (:has) ne concerne pas un squelette isolé.
      const plain = selector!.split(", .ladder:has")[0]!.trim();
      expect(skeleton.matches(plain)).toBe(false);
    }
  });
});

describe("Comparateur", () => {
  it("choisir depuis le bloc vide rend le focus à la case remplie", async () => {
    await open(mk(), /Comparateur/);
    await userEvent.click(await screen.findByRole("button", { name: "Choisir un champion" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(dialog.querySelector<HTMLButtonElement>(".mu-picker-list button")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.activeElement).toHaveClass("cmp-face");
  });
});

describe("filtre de voie", () => {
  it("explique les abréviations avec l'info-bulle commune", () => {
    render(<RoleFilter label="Voies" allLabel="Toutes" value={null} onChange={() => {}} />);
    const jungle = screen.getByRole("button", { name: /Jungle/ });
    expect(jungle).toHaveAttribute("data-tip", "Jungle");
    expect(jungle).not.toHaveAttribute("title");
  });
});

describe("Duo : signe de la synergie", () => {
  it("seule une synergie négative est marquée", async () => {
    const bridge = mk();
    bridge.getDuo.mockResolvedValue(sampleDuo());
    await open(bridge, /Tier list/);
    await userEvent.click(await screen.findByRole("tab", { name: t("tierlist.tab.duo") }));
    await waitFor(() => expect(document.querySelectorAll("td.duo-syn")).toHaveLength(2));
    const [plus, minus] = Array.from(document.querySelectorAll("td.duo-syn"));
    expect(plus).not.toHaveClass("down");
    expect(minus).toHaveClass("down");
  });
});
