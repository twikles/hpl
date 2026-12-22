import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { writeRankCache } from "./account";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleProfile, sampleState } from "./fixtures";
import { fakeBridge, sampleAccount, type FakeBridge } from "./testing";

function setup(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
}
const idle = () => sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null });

beforeEach(() => localStorage.clear());

describe("état « aucun compte lié »", () => {
  it("la carte et l'Accueil invitent à ouvrir le client ou à saisir un Riot ID", async () => {
    const bridge = fakeBridge(idle(), undefined, { accounts: { accounts: [], active: null } });
    setup(bridge);
    expect(await screen.findByRole("button", { name: /Aucun compte lié/ })).toBeInTheDocument();
    const me = screen.getByRole("region", { name: "Moi" });
    expect(await within(me).findByText(/Ouvre League of Legends, ou saisis un Riot ID/)).toBeInTheDocument();
    expect(bridge.getProfile).not.toHaveBeenCalled();
    // « Ajouter » depuis l'Accueil ouvre la saisie dans la carte du compte.
    await userEvent.click(within(me).getByRole("button", { name: "Ajouter" }));
    expect(await screen.findByRole("dialog", { name: "Comptes liés" })).toBeInTheDocument();
    expect(screen.getByLabelText("Ajouter un compte (Nom#TAG)")).toBeInTheDocument();
  });
});

describe("compte sans serveur", () => {
  it("affiche le compte et le dernier rang connu, marqués « non actualisé »", async () => {
    writeRankCache({ gameName: "Lavande", tagLine: "EUW" }, sampleProfile().solo, "puuid-me");
    const bridge = fakeBridge(idle());
    bridge.getProfile.mockRejectedValue("unreachable");
    bridge.getHome.mockRejectedValue("unreachable");
    setup(bridge);
    const card = await screen.findByRole("button", { name: /Lavande/, expanded: false });
    expect(card).toHaveTextContent("Niveau 312");
    await screen.findByText(/non actualisé/, { selector: ".acc-card *" });
    expect(card).toHaveTextContent("Émeraude II · 64 LP");
    const me = screen.getByRole("region", { name: "Moi" });
    expect(await within(me).findByText(/non actualisé/)).toBeInTheDocument();
    expect(within(me).getByText(/Émeraude II · 64 LP/)).toBeInTheDocument();
    expect(within(me).getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
  });

  it("sans cache local, le rang est dit inconnu et non « non classé »", async () => {
    const bridge = fakeBridge(idle());
    bridge.getProfile.mockRejectedValue("unreachable");
    setup(bridge);
    const card = await screen.findByRole("button", { name: /Lavande/, expanded: false });
    await screen.findByText(/non actualisé/, { selector: ".acc-card *" });
    expect(card).toHaveTextContent("Rang inconnu");
    expect(card).not.toHaveTextContent("Non classé");
  });
});

describe("chargement du rang", () => {
  it("n'affiche ni « Rang inconnu » ni « Non classé » pendant la lecture", async () => {
    const bridge = fakeBridge(idle());
    bridge.getProfile.mockImplementation(() => new Promise(() => {}));
    setup(bridge);
    const card = await screen.findByRole("button", { name: /Lavande/, expanded: false });
    expect(card).toHaveTextContent("Rang…");
    expect(card).not.toHaveTextContent("Rang inconnu");
    expect(card).not.toHaveTextContent("Non classé");
  });
});

describe("compte complet", () => {
  it("rang actualisé, sans mention « non actualisé », et mis en cache", async () => {
    const bridge = fakeBridge(idle(), undefined, { accounts: { accounts: [sampleAccount()], active: { gameName: "Lavande", tagLine: "EUW" } } });
    setup(bridge);
    const card = await screen.findByRole("button", { name: /Lavande/, expanded: false });
    await within(card).findByText(/Émeraude II · 64 LP/);
    expect(card).not.toHaveTextContent("non actualisé");
    expect(localStorage.getItem("hpl.rank.puuid-me")).toContain("EMERALD");
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(screen.queryByText(/non actualisé/)).toBeNull();
  });
});
