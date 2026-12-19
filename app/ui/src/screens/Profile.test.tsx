import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import LpChart from "../components/profile/LpChart";
import { sampleLp, sampleProfile, sampleState } from "../fixtures";
import { fakeBridge, sampleAccount } from "../testing";

function renderApp(bridge = fakeBridge(sampleState())) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

async function openProfile(bridge = fakeBridge(sampleState())) {
  renderApp(bridge);
  await userEvent.click(screen.getByRole("button", { name: "Profil" }));
  return bridge;
}

describe("Profil", () => {
  it("loads nothing for the Profile screen before the tab is opened (only the account card reads the profile)", async () => {
    const bridge = renderApp();
    await screen.findByRole("button", { name: /Lavande/ });
    expect(bridge.getProfile.mock.calls.length).toBeLessThanOrEqual(1);
    expect(bridge.getHistory).not.toHaveBeenCalled();
    expect(bridge.getLp).not.toHaveBeenCalled();
  });

  it("shows my identity, ranks, LP curve and top champions", async () => {
    const bridge = await openProfile();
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

  it("coming back from Réglages asks for the profile once more, not twice", async () => {
    const bridge = await openProfile();
    await screen.findByRole("heading", { name: /Lavande/ });
    const first = bridge.getProfile.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Réglages" }));
    await userEvent.click(screen.getByRole("button", { name: "Profil" }));
    await screen.findByRole("heading", { name: /Lavande/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge.getProfile).toHaveBeenCalledTimes(first + 1);
  });

  it("shows skeletons while loading", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getProfile.mockImplementation(() => new Promise(() => {}));
    await openProfile(bridge);
    expect(await screen.findByText("Chargement du profil…")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
  });

  it("an unranked queue says so", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getProfile.mockResolvedValue(sampleProfile({ flex: null }));
    await openProfile(bridge);
    expect(await screen.findByRole("region", { name: "Flexible : non classé" })).toHaveTextContent("Non classé");
  });

  it("searches a friend by Riot ID, then goes back to me", async () => {
    const bridge = await openProfile();
    await screen.findByRole("heading", { name: /Lavande/ });
    const input = screen.getByLabelText("Riot ID d'un ami");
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
  });

  it("an unknown friend shows a French error and can be retried", async () => {
    const bridge = await openProfile();
    await screen.findByRole("heading", { name: /Lavande/ });
    bridge.getProfile.mockRejectedValueOnce("not_found");
    await userEvent.type(screen.getByLabelText("Riot ID d'un ami"), "Personne#EUW{enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Aucun joueur avec ce Riot ID sur EUW.");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("heading", { name: /Personne/ })).toBeInTheDocument();
  });

  it("without client nor setting, points to Réglages", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "disconnected", selection: null }));
    bridge.listAccounts.mockResolvedValue({ accounts: [], active: null });
    await openProfile(bridge);
    expect(await screen.findByText(/renseigne « Mon Riot ID » dans Réglages/)).toBeInTheDocument();
    expect(bridge.getProfile).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir les Réglages" }));
    expect(await screen.findByLabelText("Mon Riot ID")).toBeInTheDocument();
  });

  it("uses the « Mon Riot ID » setting when the client is closed", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.listAccounts.mockResolvedValue({
      accounts: [sampleAccount("Lavande", { origin: "manual" })],
      active: { gameName: "Lavande", tagLine: "EUW" },
    });
    await openProfile(bridge);
    expect(await screen.findByText("Niveau 312 · Mon Riot ID")).toBeInTheDocument();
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
