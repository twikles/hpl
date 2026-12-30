import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { settingsPage, openMyProfile } from "../../../testing";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../../App";
import { BridgeContext } from "../../../bridge";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleLiveGame, sampleState } from "../../../fixtures";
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
/** Les quatre chiffres posés sur l'image, sous mon rang. */
const tiles = async () => (await within(await screen.findByRole("region", { name: "Joueur" })).findByText("KDA")).closest("dl")!;
const games = () => screen.findByRole("list", { name: "Dernières parties" });

const openProfile = openMyProfile;

describe("tableau de bord", () => {
  it("montre titre, files, huit mesures, huit parties, champions et rôles", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => Promise.resolve(scored(sampleHistory(start, puuid))));
    show(b);
    expect(screen.getByRole("heading", { level: 1, name: "Accueil" })).toBeInTheDocument();
    const list = await tiles();
    // Quatre sous mon rang, quatre dans la saison.
    expect(list.querySelectorAll("dt")).toHaveLength(4);
    expect(document.querySelectorAll(".hm .figures dt")).toHaveLength(8);
    expect(within(list).getByText("Note")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /^Dernières parties\s?: 27 dernières parties$/ })).toBeInTheDocument();
    const files = screen.getByRole("group", { name: "File" });
    expect(within(files).getByRole("button", { name: "Tout" })).toHaveAttribute("aria-pressed", "true");
    expect(within(await games()).getAllByRole("button")).toHaveLength(8);
    expect(within(await games()).getAllByText("Note 70 sur 100")).toHaveLength(8);
    expect(screen.getByRole("list", { name: "Champions" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Résultats par rôle" })).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("Point fort : Vision, 88 sur 100")).toHaveAttribute("data-tip", expect.stringMatching(/^Moyenne sur \d+ parties$/));
  });

  it("les chiffres qui changent reviennent en fondu : mesures et saison, pas tout l'écran", async () => {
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
    expect(faded).toEqual(expect.arrayContaining(["figures", "hm-cols"]));
    expect(faded).not.toContain("hm-stage");
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });

  it("changer de file filtre sur place, sans nouvel appel ; la Flex montre le rang flex", async () => {
    const b = show();
    await tiles();
    const calls = b.getHistory.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Flex" }));
    expect(screen.getByRole("region", { name: "Flex" })).toHaveTextContent("Platine I");
    expect(screen.queryByRole("button", { name: "ARAM" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Normale" }));
    await userEvent.click(screen.getByRole("button", { name: "Solo" }));
    expect(b.getHistory.mock.calls.length).toBe(calls);
  });

  it("le filtre de rôle restreint les parties ; rôle jamais joué : message", async () => {
    show();
    await tiles();
    const roles = screen.getByRole("group", { name: "Rôle" });
    await userEvent.click(within(roles).getByRole("button", { name: "Top" }));
    expect(await screen.findByText(/Au moins \d+ parties nécessaires/)).toBeInTheDocument();
    await userEvent.click(within(roles).getByRole("button", { name: "Mid" }));
    expect(await tiles()).toBeInTheDocument();
  });

  it("ancien serveur sans notes : tiret au score, ni note ni point fort", async () => {
    show();
    const list = await tiles();
    expect(within(list).getByText("Note").closest("div")).toHaveTextContent("—");
    expect(screen.queryByText(/Note \d+ sur 100/)).toBeNull();
    expect(screen.queryByText(/^Point fort/)).toBeNull();
  });

  it("historique en échec : alerte puis nouvel essai", async () => {
    const b = idle();
    b.getHistory.mockRejectedValue("unreachable");
    show(b);
    expect(await screen.findByRole("alert")).toHaveTextContent("Historique non chargé");
    b.getHistory.mockImplementation((puuid, start) => Promise.resolve(sampleHistory(start, puuid)));
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await tiles()).toBeInTheDocument();
  });

  it("historique en échec : ni squelette ni « chargement » sans fin", async () => {
    const b = idle();
    b.getHistory.mockRejectedValue("unreachable");
    show(b);
    await screen.findByRole("alert");
    expect(document.querySelector(".skel")).toBeNull();
    expect(screen.queryByText(/Chargement|Calcul des statistiques/)).toBeNull();
    expect(screen.getAllByText("Parties non chargées.")).toHaveLength(2);
  });

  it("aucun fait marquant : pas de bloc vide", async () => {
    show();
    await tiles();
    expect(screen.queryByRole("list", { name: "Faits marquants" })).toBeNull();
  });

  it("un fait marquant est écrit avec son champion et son jour ; « Tout l'historique » ouvre l'Historique", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      if (start === 0) page.matches[0]!.participants.find((p) => p.puuid === puuid)!.pentaKills = 1;
      return Promise.resolve(page);
    });
    show(b);
    await tiles();
    const card = screen.getByRole("list", { name: "Faits marquants" });
    expect(card).toHaveTextContent(/Pentakill.*Ahri/);
    await userEvent.click(screen.getByRole("button", { name: "Tout l'historique" }));
    expect(await screen.findByRole("button", { name: "Historique", current: "page" })).toBeInTheDocument();
  });

  const oneFriend = (b: FakeBridge) => {
    b.listFriends.mockResolvedValue([{ puuid: "puuid-live1", riotId: { gameName: "Ami", tagLine: "EUW" }, profileIconId: 1, addedAtMs: 0 }]);
    b.getFriendGame.mockResolvedValue({ ...sampleLiveGame(), startedAtMs: Date.now() - 600_000 });
  };

  it("sans ami en partie : rien n'occupe la place, et une partie de la pellicule s'ouvre dans l'Historique", async () => {
    show();
    const first = within(await games()).getAllByRole("button")[0]!;
    expect(screen.queryByRole("button", { name: /^Voir la partie de/ })).toBeNull();
    expect(first).toHaveTextContent(/Victoire/);
    await userEvent.click(first);
    expect(await screen.findByRole("button", { name: "Historique", current: "page" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Tableau des scores" })).toBeInTheDocument();
  });

  it("survoler une partie met son champion en scène, le quitter rend le mien", async () => {
    const b = idle();
    b.getCatalog.mockResolvedValue(sampleCatalog());
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      if (start === 0) Object.assign(page.matches[1]!.participants.find((p) => p.puuid === puuid)!, { championId: 222, championName: "Jinx" });
      return Promise.resolve(page);
    });
    show(b);
    const list = await games();
    const scene = () => document.querySelector(".scene img:last-child")?.getAttribute("src");
    await waitFor(() => expect(scene()).toContain("/centered/Ahri_0.jpg"));
    await userEvent.hover(within(list).getAllByRole("button")[1]!);
    await waitFor(() => expect(scene()).toContain("/centered/Jinx_0.jpg"));
    await userEvent.unhover(list);
    await waitFor(() => expect(scene()).toContain("/centered/Ahri_0.jpg"));
  });

  it("un ami en partie est annoncé et sa partie s'ouvre", async () => {
    const b = idle();
    oneFriend(b);
    show(b);
    await userEvent.click(await screen.findByRole("button", { name: "Voir la partie de Ami#EUW" }));
    expect(await screen.findByRole("button", { name: "En direct", current: "page" })).toBeInTheDocument();
  });

  it("ni liste d'amis ni « Forme et LP » sur l'Accueil", async () => {
    show();
    await tiles();
    expect(screen.queryByRole("region", { name: "Amis" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Forme et LP" })).toBeNull();
    expect(screen.getByRole("region", { name: "Solo/Duo" })).not.toHaveTextContent("Flex");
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

  it("poste lu sur chaque partie, et pas de région quand elle est inconnue", async () => {
    const b = idle();
    b.listAccounts.mockResolvedValue({ accounts: [sampleAccount("Lavande", { region: "" })], active: { gameName: "Lavande", tagLine: "EUW" } });
    const { container } = { container: document.body };
    show(b);
    await tiles();
    expect(within(await games()).getAllByText(/, Mid$/)).toHaveLength(8);
    expect(container.querySelector(".hm-tag")!.textContent).toMatch(/^#EUW/);
  });

  it("pas de bouton Overlay sur l'accueil : il se règle dans les réglages", async () => {
    show();
    await tiles();
    expect(screen.queryByRole("button", { name: "Overlay en jeu" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Réglages" }));
    await settingsPage("Overlay en jeu");
    expect(await screen.findByRole("switch", { name: /Afficher l'overlay/ })).toBeInTheDocument();
  });

  it("peu de parties : la pellicule n'a que les siennes, sans cadre vide", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      return Promise.resolve({ ...page, matches: page.matches.slice(0, 3), hasMore: false });
    });
    show(b);
    await tiles().catch(() => {});
    expect((await games()).children).toHaveLength(3);
  });

  it("sans écart à montrer, pas de « vs ta moyenne »", async () => {
    const b = idle();
    b.getHistory.mockImplementation((puuid, start) => {
      const page = sampleHistory(start, puuid);
      return Promise.resolve({ ...page, matches: page.matches.slice(0, 6), hasMore: false });
    });
    show(b);
    await tiles();
    expect(screen.queryByText(/.+ dernières, vs les .+ d'avant/)).toBeNull();
    cleanup();
    show();
    expect((await screen.findAllByText(/.+ dernières, vs les .+ d'avant/)).length).toBeGreaterThan(0);
  });

  it("mon nom ouvre mon profil complet (courbe de LP)", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir le profil de Lavande#EUW" }));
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

  it("mon profil ouvert depuis l'Accueil n'est ni « d'un ami » ni une recherche récente", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Ouvrir le profil de Lavande#EUW" }));
    expect(await screen.findByRole("region", { name: "Courbe de LP" })).toBeInTheDocument();
    expect(screen.queryByText(/Profil d'un ami/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Suivre/ })).toBeNull();
    expect(localStorage.getItem("hpl.recentPlayers") ?? "").not.toContain("Lavande");
  });

  it("une file ou un rôle choisi : le compte dit sur combien de dernières parties il porte", async () => {
    show();
    await tiles();
    await userEvent.click(screen.getByRole("button", { name: "Solo" }));
    expect(screen.getByRole("heading", { name: /^Dernières parties\s?: \d+ sur les \d+ dernières parties$/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Tout" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Top" }));
    expect(screen.getByRole("heading", { name: /^Dernières parties\s?: 0 sur les 27 dernières parties$/ })).toBeInTheDocument();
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
      const roles = n ? [{ role: "mid" as const, games: n, wins: n / 2, share: 1, champions }] : [];
      return Promise.resolve({ puuid, queue, import: step, games: n, wins: n / 2, losses: n / 2, kills: 0, deaths: 0, assists: 0, kda: 3, champions, roles });
    });
    return b;
  };
  /** Le bloc de la saison : champions et rôles, avec leur source en tête. */
  const perf = async () => (await screen.findByRole("list", { name: "Champions" })).closest("section")!;
  const lanes = () => screen.findByRole("list", { name: "Résultats par rôle" });

  it("champions et rôles portent sur la saison, et le disent", async () => {
    const b = show(withSeason({}, 480));
    expect(await within(await perf()).findByText("Saison (Faille) · 480 parties")).toBeInTheDocument();
    expect(await perf()).toHaveTextContent("240 V 240 D");
    expect(await lanes()).toHaveAttribute("aria-description", "Saison (Faille) · 480 parties");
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
    expect(await within(await perf()).findByText(/Dernières parties/)).toBeInTheDocument();
    expect(b.getSeasonStats).toHaveBeenCalledWith(ME_PUUID, 400);
    expect(b.getSeasonStats).toHaveBeenCalledWith(ME_PUUID, 430);
    expect(b.requestSeasonImport).toHaveBeenCalledTimes(1);
  });

  it("montre la progression de l'import", async () => {
    show(withSeason({ state: "importing", imported: 120, pending: 360 }, 120));
    expect(await within(await perf()).findByText("Import 120/480")).toBeInTheDocument();
    expect(await lanes()).toHaveAttribute("aria-description", "Saison (Faille) · 120 parties");
  });

  it("import à peine commencé : les dernières parties, plus nombreuses, restent affichées", async () => {
    show(withSeason({ state: "importing", imported: 4, pending: 476 }, 4));
    expect(await within(await perf()).findByText("27 dernières parties · Import 4/480")).toBeInTheDocument();
    expect(await lanes()).toHaveAttribute("aria-description", "27 dernières parties");
  });

  it("saison indisponible (ancien serveur) : les dernières parties, dit comme tel", async () => {
    show();
    expect(await within(await perf()).findByText("27 dernières parties · Saison indisponible")).toBeInTheDocument();
  });

  it("un rôle choisi : champions et chiffres de la saison à ce rôle, même sans partie récente", async () => {
    const b = withSeason({}, 480);
    const base = b.getSeasonStats.getMockImplementation()!;
    const thresh = { championId: 412, championName: "Thresh", games: 35, wins: 21, losses: 14, kda: 4, avgKills: 1, avgDeaths: 4, avgAssists: 15, csPerMin: 1 };
    b.getSeasonStats.mockImplementation(async (p, q) => {
      const s = await base(p, q);
      return { ...s, roles: [...s.roles, { role: "support", games: 35, wins: 21, share: 0.07, champions: [thresh] }] };
    });
    show(b);
    await within(await perf()).findByText("Saison (Faille) · 480 parties");
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Support" }));
    expect(within(await perf()).getByText("Saison (Faille) · 35 parties", { selector: "small" })).toBeInTheDocument();
    expect(within(await screen.findByRole("list", { name: "Champions" })).getAllByRole("listitem")).toHaveLength(1);
    const top = document.querySelector<HTMLElement>(".hm-who .figures")!;
    expect(top).toHaveTextContent(/Parties35/);
    expect(top).toHaveTextContent(/Winrate60,0/);
    expect(top).toHaveTextContent(/KDA4,00/);
    expect(screen.getAllByText("Aucune partie récente.")).toHaveLength(1);
    expect(await lanes()).toHaveAttribute("aria-description", "Saison (Faille) · 480 parties");
  });

  it("serveur plus ancien : sans champions par rôle, les dernières parties, et c'est dit", async () => {
    const b = withSeason({}, 480);
    const base = b.getSeasonStats.getMockImplementation()!;
    b.getSeasonStats.mockImplementation(async (p, q) => {
      const s = await base(p, q);
      return { ...s, roles: s.roles.map((r) => ({ ...r, role: "top" as const, champions: [] })) };
    });
    show(b);
    await within(await perf()).findByText("Saison (Faille) · 480 parties");
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: "Top" }));
    expect(count()).toHaveTextContent("0 sur les 27 dernières parties");
    expect(document.getElementById("hm-why")).toHaveTextContent("Dernières parties");
  });

  const source = () => screen.findByRole("group", { name: "Champions et rôles" });
  const count = () => document.querySelector(".hm-season header [role=status]")!;

  it("bascule Dernières parties / Saison : champions, rôles et compteur suivent", async () => {
    show(withSeason({}, 480));
    await within(await perf()).findByText("Saison (Faille) · 480 parties");
    const toggle = await source();
    expect(within(toggle).getByRole("button", { name: "Saison" })).toHaveAttribute("aria-pressed", "true");
    expect(count()).toHaveTextContent("Saison (Faille) · 480 parties");
    // Les mesures du haut ne sont pas détaillées par saison : leur titre le dit.
    expect(screen.getByRole("heading", { name: /^Dernières parties\s?: 27 dernières parties$/ })).toBeInTheDocument();
    await userEvent.click(within(toggle).getByRole("button", { name: "Dernières parties" }));
    expect(count()).toHaveTextContent("27 dernières parties");
    expect(within(await perf()).getByText("27 dernières parties")).toBeInTheDocument();
    expect(await lanes()).toHaveAttribute("aria-description", "27 dernières parties");
    await userEvent.click(within(toggle).getByRole("button", { name: "Saison" }));
    expect(count()).toHaveTextContent("Saison (Faille) · 480 parties");
  });

  it("saison absente : option désactivée, raison écrite", async () => {
    show();
    await tiles();
    const toggle = await source();
    const option = within(toggle).getByRole("button", { name: "Saison" });
    await within(document.querySelector<HTMLElement>(".hm-season header")!).findByText("Saison indisponible");
    expect(option).toBeDisabled();
    expect(option).toHaveAccessibleDescription("Saison indisponible");
    expect(within(toggle).getByRole("button", { name: "Dernières parties" })).toHaveAttribute("aria-pressed", "true");
    expect(count()).toHaveTextContent("27 dernières parties");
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
