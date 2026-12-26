import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleChampionPlayers, sampleState } from "../fixtures";
import { fakeBridge, type FakeBridge, openScreen, withTierTable } from "../testing";

const names = sampleCatalog().championNames;
const SAID = /D'après les parties collectées par HPL, triés par rang officiel/;
const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const mk = () => {
  const bridge = idle();
  bridge.getOtps.mockResolvedValue(sampleChampionPlayers({ championId: null }));
  return bridge;
};

async function start(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await screen.findByRole("button", { name: /Tier list/ });
}
const otpTab = async (bridge: FakeBridge) => {
  await start(bridge);
  await openScreen("Classements");
  await userEvent.click(await screen.findByRole("button", { name: "OTP" }));
};
const championPage = async (bridge: FakeBridge) => {
  await start(bridge);
  await userEvent.click(screen.getByRole("button", { name: /Tier list/ }));
  await screen.findByRole("table");
  await userEvent.click((await screen.findAllByRole("button", { name: `Ouvrir la page de ${names[103]}` }))[0]!);
  return screen.findByRole("region", { name: "Meilleurs joueurs" });
};
const lines = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);

withTierTable();

describe("Classements : onglet OTP", () => {
  it("place officielle, palier, champion et part, parties, KDA, victoires, avec la mention", async () => {
    const bridge = mk();
    await otpTab(bridge);
    const table = await screen.findByRole("table", { name: "OTP" });
    expect(bridge.getOtps).toHaveBeenCalledWith(100);
    expect(screen.getByLabelText(SAID)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OTP" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Solo/duo" })).toHaveAttribute("aria-pressed", "false");
    const [first, second] = lines(table);
    expect(first).toHaveTextContent(/^4.*Exemple#EUW.*Challenger.*1\s412 LP.*77,5\s%.*31 sur 40.*3,40.*61,3\s%.*31 parties/);
    expect(first).toHaveTextContent(names[103]!);
    expect(second).toHaveTextContent(/^58.*Grand Maître|^58.*Grandmaster/i);
    expect(second).toHaveTextContent("—");
  });

  it("nom inconnu : un libellé, ni identifiant ni lien", async () => {
    await otpTab(mk());
    const second = lines(await screen.findByRole("table", { name: "OTP" }))[1]!;
    expect(second).toHaveTextContent("Nom pas encore connu");
    expect(within(second).queryByRole("button", { name: /Ouvrir le profil/ })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("puuid");
  });

  it("recherche de champion, et « aucun » quand il n'y est pas", async () => {
    const bridge = mk();
    await otpTab(bridge);
    await screen.findByRole("table", { name: "OTP" });
    const search = screen.getByRole("searchbox", { name: "Rechercher un champion" });
    await userEvent.type(search, "zzz");
    expect(screen.getByText("Aucun joueur de ce champion dans la liste.")).toBeInTheDocument();
    await userEvent.clear(search);
    expect(lines(screen.getByRole("table", { name: "OTP" }))).toHaveLength(2);
  });

  it("liste coupée : le dit", async () => {
    const bridge = idle();
    bridge.getOtps.mockResolvedValue(sampleChampionPlayers({ championId: null, total: 340 }));
    await otpTab(bridge);
    expect(await screen.findByText("Les 2 premiers au classement, sur 340 joueurs.")).toBeInTheDocument();
  });

  it("liste vide : collecte en cours", async () => {
    const bridge = idle();
    bridge.getOtps.mockResolvedValue(sampleChampionPlayers({ championId: null, total: 0, players: [] }));
    await otpTab(bridge);
    expect(await screen.findByText(/Collecte en cours : aucun joueur n'a encore 10 parties/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("serveur ancien : message ; injoignable : Réessayer", async () => {
    const bridge = idle();
    bridge.getOtps.mockRejectedValueOnce("unreachable");
    await otpTab(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText(/Ce serveur ne propose pas encore cette liste/)).toBeInTheDocument();
  });

  it("Solo/duo ne change pas et ne montre rien d'OTP", async () => {
    const bridge = mk();
    await otpTab(bridge);
    await screen.findByRole("table", { name: "OTP" });
    await userEvent.click(screen.getByRole("button", { name: "Solo/duo" }));
    expect(await screen.findByRole("list", { name: "Podium" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "OTP" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(SAID)).not.toBeInTheDocument();
  });

  it("ouvrir un profil puis revenir rend l'onglet OTP", async () => {
    await otpTab(mk());
    await userEvent.click(await screen.findByRole("button", { name: "Ouvrir le profil de Exemple#EUW" }));
    await screen.findByRole("heading", { level: 1, name: "Profil" });
    await userEvent.click(screen.getByRole("button", { name: "Écran précédent" }));
    expect(await screen.findByRole("table", { name: "OTP" })).toBeInTheDocument();
  });
});

describe("Page champion : meilleurs joueurs", () => {
  it("cinq au plus, avec la mention et les parties", async () => {
    const bridge = idle();
    bridge.getChampionPlayers.mockResolvedValue(sampleChampionPlayers());
    const box = await championPage(bridge);
    expect(await within(box).findByRole("table")).toBeInTheDocument();
    expect(bridge.getChampionPlayers).toHaveBeenCalledWith(103, 5);
    expect(within(box).getByRole("heading")).toHaveAttribute("data-tip", expect.stringMatching(SAID));
    expect(lines(within(box).getByRole("table"))[0]).toHaveTextContent(/^4.*Exemple.*61,3\s%.*31$/);
  });

  it("aucun joueur : collecte en cours ; serveur ancien : message", async () => {
    const bridge = idle();
    bridge.getChampionPlayers.mockResolvedValue(sampleChampionPlayers({ total: 0, players: [] }));
    const box = await championPage(bridge);
    expect(await within(box).findByText(/Collecte en cours : aucun joueur n'a encore 10 parties sur ce champion/)).toBeInTheDocument();
  });

  it("serveur ancien", async () => {
    const box = await championPage(idle());
    expect(await within(box).findByText(/Ce serveur ne propose pas encore cette liste/)).toBeInTheDocument();
  });

  it("le lien ouvre l'onglet OTP sur ce champion seul", async () => {
    const bridge = idle();
    bridge.getChampionPlayers.mockResolvedValue(sampleChampionPlayers());
    const base = sampleChampionPlayers({ championId: null });
    // La liste de l'onglet ne les a pas : ils ne jouent pas surtout ce champion.
    bridge.getOtps.mockResolvedValue({ ...base, players: [{ ...base.players[1]!, championId: 64 }] });
    const box = await championPage(bridge);
    await userEvent.click(await within(box).findByRole("button", { name: "Classement complet" }));
    const table = await screen.findByRole("table", { name: "OTP" });
    expect(lines(table)).toHaveLength(2);
    expect(bridge.getChampionPlayers).toHaveBeenLastCalledWith(103, 100);
    expect(screen.getByLabelText(/Tous les joueurs à 10 parties ou plus sur ce champion/)).toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Rechercher un champion" });
    expect(search).toHaveValue(names[103]!);
    await userEvent.clear(search);
    expect(lines(screen.getByRole("table", { name: "OTP" }))).toHaveLength(1);
    expect(screen.queryByLabelText(/Tous les joueurs à 10 parties/)).not.toBeInTheDocument();
  });

  it("champion filtré sans joueur au retour : la recherche reste pour en sortir", async () => {
    const bridge = idle();
    bridge.getChampionPlayers.mockResolvedValue(sampleChampionPlayers());
    bridge.getOtps.mockResolvedValue(sampleChampionPlayers({ championId: null }));
    const box = await championPage(bridge);
    bridge.getChampionPlayers.mockResolvedValue(sampleChampionPlayers({ total: 0, players: [] }));
    await userEvent.click(await within(box).findByRole("button", { name: "Classement complet" }));
    expect(await screen.findByText(/aucun joueur n'a encore 10 parties sur ce champion/)).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("searchbox", { name: "Rechercher un champion" }));
    expect(await screen.findByRole("table", { name: "OTP" })).toBeInTheDocument();
  });
});
