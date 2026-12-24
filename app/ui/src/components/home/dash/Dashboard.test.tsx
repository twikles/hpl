import { fireEvent, render, screen, within } from "@testing-library/react";
import { settingsPage } from "../../../testing";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../../App";
import { BridgeContext } from "../../../bridge";
import { ME_PUUID, sampleHistory, sampleLiveGame, sampleState } from "../../../fixtures";
import type { HistoryPage } from "../../../generated/HistoryPage";
import type { SeasonImport } from "../../../generated/SeasonImport";
import { fakeBridge, sampleAccount, type FakeBridge } from "../../../testing";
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

/** Le profil s'ouvre par le rappel du compte, sous « Tableau de bord ». */
const openProfile = async () =>
  userEvent.click(await within(screen.getByRole("navigation", { name: "Navigation" })).findByRole("button", { name: /^Ouvrir le profil de/ }));

describe("tableau de bord", () => {
  it("montre titre, files, huit tuiles, six parties, champions et rôles", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => Promise.resolve(scored(sampleHistory(start, puuid))));
    show(b);
    expect(screen.getByRole("heading", { level: 1, name: "Tableau de bord" })).toBeInTheDocument();
    const list = await tiles();
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    expect(within(list).getByText("Score HPL")).toBeInTheDocument();
    expect((await screen.findAllByText("27 dernières parties"))[0]).toHaveClass("dash-count");
    const files = screen.getByRole("group", { name: "File" });
    expect(within(files).getByRole("button", { name: "Tout" })).toHaveAttribute("aria-pressed", "true");
    expect(within(await games()).getAllByRole("button")).toHaveLength(6);
    expect(within(await games()).getAllByText("Note 70 sur 100")).toHaveLength(6);
    expect(screen.getByRole("region", { name: "Performance par champion" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Résultats par rôle" })).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByRole("region", { name: "Point fort" })).toHaveTextContent("Vision");
    expect(screen.getByRole("region", { name: "Point fort" })).toHaveTextContent("88");
  });

  it("les chiffres qui changent reviennent en fondu : tuiles et colonne de droite, pas tout l'écran", async () => {
    const faded: string[] = [];
    const animate = vi.fn(function (this: HTMLElement) {
      faded.push(this.className);
    });
    Object.assign(HTMLElement.prototype, { animate });
    show();
    await tiles();
    await games();
    expect(faded).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    expect(faded).toEqual(expect.arrayContaining(["dtiles", "dash-right"]));
    expect(faded).not.toContain("dash-grid");
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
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

  const spotlight = () => screen.findByRole("region", { name: "Partie à la une" });
  const oneFriend = (b: FakeBridge) => {
    b.listFriends.mockResolvedValue([{ puuid: "puuid-live1", riotId: { gameName: "Ami", tagLine: "EUW" }, profileIconId: 1, addedAtMs: 0 }]);
    b.getFriendGame.mockResolvedValue({ ...sampleLiveGame(), startedAtMs: Date.now() - 600_000 });
  };

  it("sans ami en partie : la dernière partie à la une, et « Voir la partie » ouvre l'Historique", async () => {
    show();
    const card = await spotlight();
    expect(await within(card).findByText("Victoire", { exact: false })).toBeInTheDocument();
    expect(within(card).getByText("Lavande")).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Voir la partie" }));
    expect(await screen.findByRole("button", { name: "Historique", current: "page" })).toBeInTheDocument();
  });

  it("les flèches passent d'une partie à l'autre", async () => {
    show();
    const card = await spotlight();
    await within(card).findByRole("button", { name: "Voir la partie" });
    const first = card.textContent;
    await userEvent.click(within(card).getByRole("button", { name: "Partie suivante" }));
    expect(card.textContent).not.toBe(first);
    await userEvent.click(within(card).getByRole("button", { name: "Partie précédente" }));
    expect(card.textContent).toBe(first);
  });

  it("un ami en partie passe à la une et sa partie s'ouvre", async () => {
    const b = idle();
    oneFriend(b);
    show(b);
    const card = await spotlight();
    await userEvent.click(await within(card).findByRole("button", { name: "Voir la partie de Ami#EUW" }));
    expect(await screen.findByRole("button", { name: "En cours", current: "page" })).toBeInTheDocument();
  });

  it("ni liste d'amis ni « Forme et LP » sur l'Accueil", async () => {
    show();
    await tiles();
    expect(screen.queryByRole("region", { name: "Amis" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Forme et LP" })).toBeNull();
    expect(screen.getByRole("region", { name: "Solo/duo" })).not.toHaveTextContent("Flex");
  });

  it("la liste d'amis reste sur l'écran Joueur", async () => {
    show();
    await openProfile();
    const card = await screen.findByRole("region", { name: "Amis" });
    expect(await within(card).findByText(/Aucun ami suivi/)).toBeInTheDocument();
  });

  it("« Recharger » redemande le profil et l'historique, sans bouton « Actualiser »", async () => {
    const b = show();
    await tiles();
    const [profiles, pages] = [b.getProfile.mock.calls.length, b.getHistory.mock.calls.length];
    expect(screen.queryByRole("button", { name: "Actualiser" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    await tiles();
    expect(b.getProfile.mock.calls.length).toBeGreaterThan(profiles);
    expect(b.getHistory.mock.calls.length).toBeGreaterThan(pages);
  });

  it("badge de poste sur chaque partie, et pas de badge de région quand elle est inconnue", async () => {
    const b = idle();
    b.listAccounts.mockResolvedValue({ accounts: [sampleAccount("Lavande", { region: "" })], active: { gameName: "Lavande", tagLine: "EUW" } });
    const { container } = { container: document.body };
    show(b);
    await tiles();
    expect(within(await games()).getAllByText("Mid")).toHaveLength(6);
    expect(container.querySelector(".dhero-region")).toBeNull();
  });

  it("la carte Overlay mène au réglage « Overlay en jeu », sans « bientôt »", async () => {
    show();
    await tiles();
    const card = screen.getByRole("region", { name: "Overlay en jeu" });
    expect(card).not.toHaveTextContent("Bientôt");
    await userEvent.click(within(card).getByRole("button", { name: "Ouvrir le réglage" }));
    expect(await screen.findByRole("switch", { name: /Overlay en jeu/ })).toBeInTheDocument();
  });

  it("peu de parties : la colonne de droite se tasse, « Performance par champion » remonte", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      return Promise.resolve({ ...page, matches: page.matches.slice(0, 3), hasMore: false });
    });
    show(b);
    await tiles().catch(() => {});
    const list = await games();
    // 3 parties sur 6 : la rangée des parties vaut la moitié, le reste passe sous les rôles.
    expect(list.closest<HTMLElement>(".dash-right")!.style.getPropertyValue("--rows")).toContain("210fr");
  });

  it("sans écart à montrer, pas de libellé « vs ta moyenne »", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      return Promise.resolve({ ...page, matches: page.matches.slice(0, 6), hasMore: false });
    });
    show(b);
    await tiles();
    expect(screen.queryByText("vs ta moyenne")).toBeNull();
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
    await settingsPage("Serveur", { advanced: true });
    const field = screen.getByLabelText("Adresse du serveur");
    await userEvent.clear(field);
    await userEvent.type(field, "http://ailleurs:1234");
    await userEvent.click(screen.getByRole("button", { name: "Recharger l'écran" }));
    expect(screen.getByLabelText("Adresse du serveur")).toHaveValue("http://ailleurs:1234");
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

  it("une file ou un rôle choisi : le compte dit sur combien de dernières parties il porte", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Solo" }));
    expect(screen.getAllByText(/^\d+ sur les \d+ dernières parties$/)[0]).toHaveClass("dash-count");
    await userEvent.click(screen.getByRole("button", { name: "Tout" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Top" }));
    expect(screen.getAllByText("0 sur les 27 dernières parties")[0]).toHaveClass("dash-count");
  });
});

describe("saison sur le tableau de bord", () => {
  const progress = (over: Partial<SeasonImport> = {}): SeasonImport => ({
    state: "complete", seasonStart: 0, total: 480, imported: 480, pending: 0, unavailable: 0, truncated: false, syncedAt: 1, ...over,
  });
  const withSeason = (over: Partial<SeasonImport>, games: number) => {
    const b = idle();
    const step = progress(over);
    b.requestSeasonImport.mockResolvedValue(step);
    b.getSeasonStats.mockImplementation((puuid, queue) => {
      const n = queue === null ? games : queue === 420 ? 60 : 0;
      const champions = n
        ? [{ championId: 103, championName: "Ahri", games: n, wins: n / 2, losses: n / 2, kda: 3, avgKills: 6, avgDeaths: 4, avgAssists: 6, csPerMin: 7 }]
        : [];
      const roles = n ? [{ role: "mid" as const, games: n, wins: n / 2, share: 1 }] : [];
      return Promise.resolve({ puuid, queue, import: step, games: n, wins: n / 2, losses: n / 2, kills: 0, deaths: 0, assists: 0, kda: 3, champions, roles });
    });
    return b;
  };
  const perf = () => screen.findByRole("region", { name: "Performance par champion" });
  const lanes = () => screen.findByRole("region", { name: "Résultats par rôle" });

  it("champions et rôles portent sur la saison, et le disent", async () => {
    const b = show(withSeason({}, 480));
    expect(await within(await perf()).findByText("Saison (Faille) · 480 parties")).toBeInTheDocument();
    expect(await perf()).toHaveTextContent("240 V - 240 D");
    expect(within(await lanes()).getByText("Saison (Faille) · 480 parties")).toBeInTheDocument();
    expect(within(await lanes()).getAllByRole("listitem")).toHaveLength(5);
    expect(await lanes()).toHaveTextContent(/Mid50,0\s%480 parties/);
    expect(await perf()).not.toHaveTextContent("importées");
    expect(b.requestSeasonImport.mock.calls).toEqual([[ME_PUUID]]);
  });

  it("la file choisie filtre aussi la saison, sans nouvelle demande d'import", async () => {
    const b = show(withSeason({}, 480));
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Solo" }));
    expect(await within(await perf()).findByText("Saison · 60 parties")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Normale" }));
    expect(await within(await perf()).findByText(/dernières parties$/)).toBeInTheDocument();
    expect(b.getSeasonStats).toHaveBeenCalledWith(ME_PUUID, 400);
    expect(b.getSeasonStats).toHaveBeenCalledWith(ME_PUUID, 430);
    expect(b.requestSeasonImport).toHaveBeenCalledTimes(1);
  });

  it("montre la progression de l'import", async () => {
    show(withSeason({ state: "importing", imported: 120, pending: 360 }, 120));
    expect(await within(await perf()).findByText("Saison (Faille) : 120/480 parties importées")).toBeInTheDocument();
    expect(within(await lanes()).getByText("Saison (Faille) · 120 parties")).toBeInTheDocument();
  });

  it("import à peine commencé : les dernières parties, plus nombreuses, restent affichées", async () => {
    show(withSeason({ state: "importing", imported: 4, pending: 476 }, 4));
    expect(await within(await perf()).findByText("27 dernières parties · Saison : 4/480 parties importées")).toBeInTheDocument();
    expect(within(await lanes()).getByText("27 dernières parties")).toBeInTheDocument();
  });

  it("saison indisponible (ancien serveur) : les dernières parties, dit comme tel", async () => {
    show();
    expect(await within(await perf()).findByText("27 dernières parties · Saison indisponible")).toBeInTheDocument();
  });

  it("un rôle choisi : les champions reviennent aux dernières parties, les rôles restent sur la saison", async () => {
    show(withSeason({}, 480));
    await within(await perf()).findByText("Saison (Faille) · 480 parties");
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Top" }));
    expect(within(await perf()).getByText("0 sur les 27 dernières parties")).toBeInTheDocument();
    expect(within(await lanes()).getByText("Saison (Faille) · 480 parties")).toBeInTheDocument();
  });

  const source = () => screen.findByRole("group", { name: "Champions et rôles" });
  const count = () => document.querySelector(".dash-count")!;

  it("bascule Dernières parties / Saison : champions, rôles et compteur suivent", async () => {
    show(withSeason({}, 480));
    await within(await perf()).findByText("Saison (Faille) · 480 parties");
    const toggle = await source();
    expect(within(toggle).getByRole("button", { name: "Saison" })).toHaveAttribute("aria-pressed", "true");
    expect(count()).toHaveTextContent("Saison (Faille) · 480 parties");
    // Les tuiles ne sont pas détaillées par saison : c'est écrit à côté.
    expect(screen.getByLabelText(/Tuiles : dernières parties/)).toBeInTheDocument();
    await userEvent.click(within(toggle).getByRole("button", { name: "Dernières parties" }));
    expect(count()).toHaveTextContent("27 dernières parties");
    expect(within(await perf()).getByText("27 dernières parties")).toBeInTheDocument();
    expect(within(await lanes()).getByText("27 dernières parties")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Tuiles : dernières parties/)).toBeNull();
    await userEvent.click(within(toggle).getByRole("button", { name: "Saison" }));
    expect(count()).toHaveTextContent("Saison (Faille) · 480 parties");
  });

  it("saison absente : option désactivée, raison écrite", async () => {
    show();
    await tiles();
    const toggle = await source();
    const option = within(toggle).getByRole("button", { name: "Saison" });
    await within(document.querySelector<HTMLElement>(".dsource")!).findByText("Saison indisponible");
    expect(option).toBeDisabled();
    expect(option).toHaveAccessibleDescription("Saison indisponible");
    expect(within(toggle).getByRole("button", { name: "Dernières parties" })).toHaveAttribute("aria-pressed", "true");
    expect(count()).toHaveTextContent("27 dernières parties");
  });

  it("un rôle choisi impose les dernières parties aux champions, et c'est dit", async () => {
    show(withSeason({}, 480));
    await within(await perf()).findByText("Saison (Faille) · 480 parties");
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Top" }));
    expect(screen.getByText("Rôle choisi : champions sur les dernières parties")).toBeInTheDocument();
    expect(count()).toHaveTextContent("0 sur les 27 dernières parties");
  });

  it("demande aussi la saison des autres comptes liés", async () => {
    const b = withSeason({}, 480);
    b.listAccounts.mockResolvedValue({
      accounts: [sampleAccount(), { ...sampleAccount("Pivoine"), puuid: "puuid-pivoine" }],
      active: { gameName: "Lavande", tagLine: "EUW" },
    });
    show(b);
    await tiles();
    expect(b.requestSeasonImport.mock.calls.map(([p]) => p).sort()).toEqual([ME_PUUID, "puuid-pivoine"].sort());
  });
});
