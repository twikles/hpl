import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../../App";
import { BridgeContext } from "../../../bridge";
import { ME_PUUID, sampleHistory, sampleLiveGame, sampleState } from "../../../fixtures";
import type { HistoryPage } from "../../../generated/HistoryPage";
import { fakeBridge, type FakeBridge } from "../../../testing";
import Art from "./Art";

beforeEach(() => localStorage.clear());

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
const show = (bridge: FakeBridge = idle()) => {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
};
const scored = (page: HistoryPage): HistoryPage => ({
  ...page,
  scores: page.matches.map((m) => ({
    matchId: m.matchId,
    players: [
      {
        puuid: ME_PUUID,
        score: 7,
        points: 70,
        rank: 2,
        axes: { combat: 60, survival: 50, vision: 88, objectives: 40, farm: 55 },
        bestOfTeam: false,
        badge: null,
      },
    ],
  })),
});
const tiles = () => screen.findByRole("list", { name: "Statistiques récentes" });
const games = () => screen.findByRole("list", { name: "Dernières parties" });

describe("tableau de bord", () => {
  it("montre titre, files, huit tuiles, six parties, champions et rôles", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => Promise.resolve(scored(sampleHistory(start, puuid))));
    show(b);
    expect(screen.getByRole("heading", { level: 1, name: "Tableau de bord" })).toBeInTheDocument();
    const list = await tiles();
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    expect(within(list).getByText("Score HPL")).toBeInTheDocument();
    expect(await screen.findByText("27 dernières parties")).toBeInTheDocument();
    const files = screen.getByRole("group", { name: "File" });
    expect(within(files).getByRole("button", { name: "Tout" })).toHaveAttribute("aria-pressed", "true");
    expect(within(await games()).getAllByRole("button")).toHaveLength(6);
    expect(within(await games()).getAllByText("Note 70 sur 100")).toHaveLength(6);
    expect(screen.getByRole("region", { name: "Performance par champion" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Résultats par rôle" })).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("region", { name: "Point fort" })).toHaveTextContent("Vision");
    expect(screen.getByRole("region", { name: "Point fort" })).toHaveTextContent("88");
  });

  it("changer de file filtre sur place, sans nouvel appel ; la Flex montre le rang flex", async () => {
    const b = show();
    await tiles();
    const calls = b.getHistory.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    expect(screen.getByRole("region", { name: "Flexible" })).toHaveTextContent("Platine I");
    await userEvent.click(screen.getByRole("button", { name: "ARAM" }));
    await userEvent.click(screen.getByRole("button", { name: "Normale" }));
    await userEvent.click(screen.getByRole("button", { name: "Solo" }));
    expect(b.getHistory.mock.calls.length).toBe(calls);
  });

  it("le filtre de rôle restreint les parties ; rôle jamais joué : message", async () => {
    show();
    await tiles();
    const roles = screen.getByRole("group", { name: "Rôle" });
    await userEvent.click(within(roles).getByRole("button", { name: "Top" }));
    expect(await screen.findByText(/Pas assez de parties/)).toBeInTheDocument();
    await userEvent.click(within(roles).getByRole("button", { name: "Mid" }));
    expect(await tiles()).toBeInTheDocument();
  });

  it("ancien serveur sans notes : tiret au score, pas d'anneau, point fort vide", async () => {
    show();
    const list = await tiles();
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    expect(within(list).getByText("Score HPL").closest("li")).toHaveTextContent("—");
    expect(screen.queryByText(/Note \d+ sur 100/)).toBeNull();
    expect(screen.getByRole("region", { name: "Point fort" })).toHaveTextContent(/Pas encore assez de parties notées/);
  });

  it("historique en échec : alerte puis nouvel essai", async () => {
    const b = idle();
    b.getHistory.mockRejectedValue("unreachable");
    show(b);
    expect(await screen.findByRole("alert")).toHaveTextContent("Statistiques indisponibles");
    b.getHistory.mockImplementation((puuid, start) => Promise.resolve(sampleHistory(start, puuid)));
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await tiles()).toBeInTheDocument();
  });

  it("aucun fait marquant : état vide", async () => {
    show();
    await tiles();
    expect(screen.getByRole("region", { name: "Faits marquants" })).toHaveTextContent(/Aucun fait marquant/);
  });

  it("un fait marquant affiche le résultat et ouvre l'Historique", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      if (start === 0) page.matches[0]!.participants.find((p) => p.puuid === puuid)!.pentaKills = 1;
      return Promise.resolve(page);
    });
    show(b);
    await tiles();
    const card = screen.getByRole("region", { name: "Faits marquants" });
    expect(card).toHaveTextContent("Pentakill");
    expect(card).toHaveTextContent("Victoire");
    await userEvent.click(within(card).getByRole("button", { name: "Tout voir" }));
    expect(await screen.findByRole("button", { name: "Historique", current: "page" })).toBeInTheDocument();
  });

  it("un ami en partie a son panneau, qui ouvre la partie", async () => {
    const b = idle();
    b.listFriends.mockResolvedValue([{ puuid: "puuid-Ami", riotId: { gameName: "Ami", tagLine: "EUW" }, profileIconId: 1, addedAtMs: 0 }]);
    b.getFriendGame.mockResolvedValue({ ...sampleLiveGame(), startedAtMs: Date.now() - 600_000 });
    show(b);
    const card = await screen.findByRole("region", { name: "Amis en partie" });
    await userEvent.click(within(card).getByRole("button", { name: "Voir la partie de Ami#EUW" }));
    expect(await screen.findByRole("button", { name: "En cours", current: "page" })).toBeInTheDocument();
  });

  it("sans ami suivi : état vide avec un accès à la recherche", async () => {
    show();
    const card = await screen.findByRole("region", { name: "Amis" });
    expect(await within(card).findByText(/Aucun ami suivi/)).toBeInTheDocument();
  });

  it("la tuile méta ouvre le détail, avec un retour", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Méta du patch" }));
    expect(await screen.findByRole("region", { name: "Serveur" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "← Tableau de bord" }));
    expect(screen.queryByRole("region", { name: "Serveur" })).toBeNull();
  });

  it("la carte du rang ouvre mon profil complet (courbe de LP)", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Voir mon profil complet" }));
    expect(await screen.findByRole("region", { name: "Courbe de LP" })).toBeInTheDocument();
  });

  it("une image qui échoue disparaît au profit du fond de repli", () => {
    const { container } = render(<Art src="https://ddragon.leagueoflegends.com/x.jpg" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
  });

  it("« Recharger » ne remonte pas les Réglages : la saisie en cours reste", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "Réglages" }));
    const field = await screen.findByLabelText("Adresse du serveur");
    await userEvent.clear(field);
    await userEvent.type(field, "http://ailleurs:1234");
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    expect(screen.getByLabelText("Adresse du serveur")).toHaveValue("http://ailleurs:1234");
  });

  it("montre le rang flex, la forme récente et la courbe de LP", async () => {
    show();
    await tiles();
    expect(screen.getByRole("region", { name: "Solo/duo" })).toHaveTextContent("Flex : Platine I");
    const progress = screen.getByRole("region", { name: "Forme et LP" });
    expect(progress).toHaveTextContent(/\d+ V - \d+ D/);
    expect(await within(progress).findByRole("img", { name: /Courbe de LP/ })).toBeInTheDocument();
  });

  it("mon profil ouvert depuis le rang n'est ni « d'un ami » ni une recherche récente", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Voir mon profil complet" }));
    expect(await screen.findByRole("region", { name: "Courbe de LP" })).toBeInTheDocument();
    expect(screen.queryByText(/Profil d'un ami/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Suivre/ })).toBeNull();
    expect(localStorage.getItem("hpl.recentPlayers") ?? "").not.toContain("Lavande");
  });
});
