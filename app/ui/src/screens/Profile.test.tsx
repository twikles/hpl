import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import LpChart from "../components/profile/LpChart";
import { sampleLp, sampleProfile, sampleState } from "../fixtures";
import { fakeBridge, sampleAccount } from "../testing";

function renderApp(bridge = fakeBridge(sampleState({ phase: "idle" })), initialTab: "home" | "profile" = "home") {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

async function openPlayer(bridge = fakeBridge(sampleState({ phase: "idle" }))) {
  renderApp(bridge);
  await userEvent.click(screen.getByRole("button", { name: "Joueur" }));
  return bridge;
}

describe("Accueil : mon profil", () => {
  it("shows my identity, ranks, LP curve and top champions", async () => {
    const bridge = renderApp();
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenCalledWith("Lavande", "EUW");
    expect(screen.getByText("Niveau 312 · Client League")).toBeInTheDocument();
    const solo = screen.getByRole("region", { name: "Solo/duo" });
    expect(within(solo).getByText("Émeraude II")).toBeInTheDocument();
    expect(within(solo).getByText("49 D")).toHaveClass("loss");
    expect(screen.getByRole("region", { name: "Flexible" })).toHaveTextContent("Platine I");
    expect(await screen.findByRole("img", { name: /Courbe de LP : de Platine I 62 LP à Émeraude II 64 LP/ })).toBeInTheDocument();
    expect(bridge.getLp).toHaveBeenCalledWith("puuid-me");
    const champs = screen.getByRole("region", { name: "Champions les plus joués" });
    expect(within(champs).getByText("Ahri")).toBeInTheDocument();
    expect(within(champs).getByText("Wukong")).toBeInTheDocument();
    expect(within(champs).getByText("8 parties")).toBeInTheDocument();
  });

  it("shows skeletons while loading", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.getProfile.mockImplementation(() => new Promise(() => {}));
    renderApp(bridge);
    expect(await screen.findByText("Chargement du profil…")).toBeInTheDocument();
  });

  it("an unranked queue says so", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.getProfile.mockResolvedValue(sampleProfile({ flex: null }));
    renderApp(bridge);
    expect(await screen.findByRole("region", { name: "Flexible : non classé" })).toHaveTextContent("Non classé");
  });

  it("uses the linked account even when the client is closed", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    bridge.listAccounts.mockResolvedValue({
      accounts: [sampleAccount("Lavande", { origin: "manual" })],
      active: { gameName: "Lavande", tagLine: "EUW" },
    });
    renderApp(bridge);
    expect(await screen.findByText("Niveau 312 · Mon Riot ID")).toBeInTheDocument();
  });

  it("without any account, points to the client or the account list", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "disconnected", phase: "idle", selection: null }));
    bridge.listAccounts.mockResolvedValue({ accounts: [], active: null });
    renderApp(bridge);
    expect(await screen.findByText(/Ouvre League of Legends, ou saisis un Riot ID/)).toBeInTheDocument();
    expect(bridge.getProfile).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir les Réglages" }));
    expect(await screen.findByLabelText("Mon Riot ID")).toBeInTheDocument();
  });

  it("the Home profile and the Player screen share the same profile view", async () => {
    const bridge = renderApp();
    await screen.findByRole("heading", { name: /Lavande/ });
    await userEvent.click(screen.getByRole("button", { name: "Joueur" }));
    await userEvent.type(await screen.findByLabelText("Riot ID d'un ami"), "Mira Belle#0042{enter}");
    const friend = await screen.findByRole("heading", { name: /Mira Belle/ });
    expect(friend).toBeInTheDocument();
    // Mêmes sections que sur l'Accueil.
    for (const name of ["Solo/duo", "Flexible", "Champions les plus joués", "Courbe de LP"]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Mira Belle", "0042");
  });
});

describe("Joueur : recherche", () => {
  it("opens on a search prompt, not on my profile", async () => {
    await openPlayer();
    expect(await screen.findByText(/Saisis le Riot ID d'un joueur/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Solo/duo" })).toBeNull();
  });

  it("searches a friend by Riot ID, then goes back home to my profile", async () => {
    const bridge = await openPlayer();
    const input = await screen.findByLabelText("Riot ID d'un ami");
    const before = bridge.getProfile.mock.calls.length;
    await userEvent.type(input, "Mira{enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Format attendu : Nom#TAG");
    expect(bridge.getProfile).toHaveBeenCalledTimes(before);
    await userEvent.clear(input);
    await userEvent.type(input, "Mira Belle#0042{enter}");
    expect(await screen.findByRole("heading", { name: /Mira Belle/ })).toBeInTheDocument();
    expect(bridge.getProfile).toHaveBeenLastCalledWith("Mira Belle", "0042");
    expect(screen.getByText(/Profil d'un ami/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "← Mon profil" }));
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accueil", current: "page" })).toBeInTheDocument();
  });

  it("an unknown friend shows a French error and can be retried", async () => {
    const bridge = await openPlayer();
    bridge.getProfile.mockRejectedValueOnce("not_found");
    await userEvent.type(await screen.findByLabelText("Riot ID d'un ami"), "Personne#EUW{enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Aucun joueur avec ce Riot ID sur EUW.");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("heading", { name: /Personne/ })).toBeInTheDocument();
  });

  it("leaving a friend for the Home tab shows my profile again", async () => {
    await openPlayer();
    await userEvent.type(await screen.findByLabelText("Riot ID d'un ami"), "Mira Belle#0042{enter}");
    await screen.findByRole("heading", { name: /Mira Belle/ });
    await userEvent.click(screen.getByRole("button", { name: "Accueil" }));
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
  });
});

describe("courbe de LP", () => {
  it("needs two snapshots", () => {
    const one = sampleLp().points.slice(0, 1);
    render(<LpChart points={one} />);
    expect(screen.getByText(/Un seul relevé/)).toBeInTheDocument();
  });

  it("shows the LP gained, losses in muted style", () => {
    const pts = sampleLp().points;
    const { rerender } = render(<LpChart points={pts} />);
    expect(screen.getByText("+302 LP")).not.toHaveClass("down");
    rerender(<LpChart points={[...pts].reverse().map((p, i) => ({ ...p, at: i }))} />);
    expect(screen.getByText("−302 LP")).toHaveClass("down");
  });
});
