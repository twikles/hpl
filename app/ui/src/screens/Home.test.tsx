import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleHome, sampleState } from "../fixtures";
import { fakeBridge, type FakeBridge } from "../testing";

function renderHome(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
}

// Les tuiles sont remplacées quand le profil arrive : attendre le tableau de bord avant de cliquer.
const openMeta = async () => {
  await screen.findByRole("list", { name: "Statistiques récentes" });
  await userEvent.click(screen.getByRole("button", { name: "Patch et rotation" }));
};

const home = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

describe("Accueil", () => {
  it("s'ouvre par défaut et montre les trois cartes (état complet)", async () => {
    const bridge = home();
    renderHome(bridge);
    expect(await screen.findByRole("main", { name: "Tableau de bord" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /Lavande/ })).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Dernières parties" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Dernières parties" }).children).toHaveLength(6);
    await openMeta();
    const meta = await screen.findByRole("region", { name: "Méta du patch 26.10" });
    expect(await within(meta).findByText("Les plus bannis")).toBeInTheDocument();
    expect(within(meta).getByText("En hausse")).toBeInTheDocument();
    const server = screen.getByRole("region", { name: "Serveur" });
    expect(await within(server).findByText("26.10")).toBeInTheDocument();
    expect(within(server).getByText("Active")).toBeInTheDocument();
    expect(within(server).getByRole("img", { name: "Serveur connecté" })).toBeInTheDocument();
    expect(bridge.getHome).toHaveBeenCalledWith("DIAMOND", null);
  });

  it("sans Riot ID : invite à le régler, la méta reste affichée", async () => {
    const bridge = home();
    bridge.listAccounts.mockResolvedValue({ accounts: [], active: null });
    renderHome(bridge);
    const me = await screen.findByRole("region", { name: "Moi" });
    expect(await within(me).findByText(/Aucun compte lié/)).toBeInTheDocument();
    await userEvent.click(within(me).getByRole("button", { name: "Ouvrir les Réglages" }));
    expect(await screen.findByLabelText("Adresse du serveur")).toBeInTheDocument();
  });

  it("serveur injoignable : message et accès aux réglages", async () => {
    const bridge = home();
    bridge.getHome.mockRejectedValue("unreachable");
    renderHome(bridge);
    await openMeta();
    const server = screen.getByRole("region", { name: "Serveur" });
    expect(await within(server).findByRole("alert")).toHaveTextContent("Serveur injoignable");
    expect(within(server).getByRole("img", { name: "Serveur injoignable" })).toBeInTheDocument();
    expect(within(server).getByRole("button", { name: "Ouvrir les Réglages" })).toBeInTheDocument();
    expect(await within(screen.getByRole("region", { name: "Méta du patch" })).findByRole("alert")).toBeInTheDocument();
    bridge.getHome.mockResolvedValue(sampleHome());
    await userEvent.click(within(server).getByRole("button", { name: "Réessayer" }));
    expect(await within(server).findByText("26.10")).toBeInTheDocument();
  });

  it("base vide : « encore N parties à analyser »", async () => {
    const bridge = home();
    bridge.getHome.mockResolvedValue(
      sampleHome({ totalMatches: 0, matches: 0, topByRole: [], rising: [], falling: [], mostBanned: [] }),
    );
    renderHome(bridge);
    await openMeta();
    const meta = screen.getByRole("region", { name: /Méta du patch/ });
    expect(await within(meta).findByText(/Encore 1\s000 parties à analyser/)).toBeInTheDocument();
  });

  it("base peu remplie : le compteur de la tranche affichée compte, pas le total", async () => {
    const bridge = home();
    bridge.getHome.mockResolvedValue(sampleHome({ totalMatches: 50_000, matches: 400 }));
    renderHome(bridge);
    await openMeta();
    const meta = screen.getByRole("region", { name: /Méta du patch/ });
    expect(await within(meta).findByText(/Encore 600 parties à analyser/)).toBeInTheDocument();
  });

  it("statut de collecte inconnu : texte de repli", async () => {
    const bridge = home();
    const base = sampleHome();
    bridge.getHome.mockResolvedValue({ ...base, crawler: { ...base.crawler, status: "futur" as never } });
    renderHome(bridge);
    await openMeta();
    const server = screen.getByRole("region", { name: "Serveur" });
    expect(await within(server).findByText("Inconnue")).toBeInTheDocument();
  });

  it("n'appelle pas le serveur avant d'avoir l'état de l'application", async () => {
    const bridge = fakeBridge(null);
    renderHome(bridge);
    await screen.findByRole("main", { name: "Tableau de bord" });
    await openMeta();
    expect(bridge.getHome).not.toHaveBeenCalled();
    bridge.emit(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    expect(await screen.findByText("26.10", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(bridge.getHome).toHaveBeenCalledTimes(1);
  });

  it("une dernière partie ouvre l'Historique", async () => {
    renderHome(home());
    const games = await screen.findByRole("list", { name: "Dernières parties" });
    await userEvent.click(within(games).getAllByRole("button")[0]!);
    expect(await screen.findByRole("button", { name: "Historique", current: "page" })).toBeInTheDocument();
  });
});
