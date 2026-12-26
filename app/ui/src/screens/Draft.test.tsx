import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCatalog, sampleDraft, sampleSettings, sampleState, sampleTierlist, tierEntry } from "../fixtures";
import type { AppState } from "../generated/AppState";
import { fakeBridge, type FakeBridge } from "../testing";

const names = sampleCatalog().championNames;
const [AHRI, JINX, THRESH, LEE, WUKONG, YASUO, DARIUS] = [103, 222, 412, 64, 62, 157, 122];

/** Voie mid : un champion banni, un pris, un hors-méta, trois libres. */
const entries = () => [
  tierEntry(AHRI, "mid", { grade: "S", score: 3, winRate: 0.53, games: 900 }),
  tierEntry(WUKONG, "mid", { grade: "A", score: 2, winRate: 0.51, games: 700 }),
  tierEntry(YASUO, "mid", { grade: "B", score: 1, winRate: 0.49, games: 400 }),
  tierEntry(JINX, "mid", { grade: "S", score: 4, winRate: 0.55, games: 600 }),
  tierEntry(THRESH, "mid", { grade: "S", score: 3.5, winRate: 0.54, games: 500 }),
  tierEntry(DARIUS, "mid", { grade: "D", score: 0.5, winRate: 0.46, games: 80, offMeta: true }),
  tierEntry(LEE, "jungle", { grade: "S", score: 5, winRate: 0.52, games: 900 }),
];
const picking = (over: Partial<AppState> = {}) =>
  sampleState({
    selection: null,
    stats: null,
    labels: null,
    draft: sampleDraft({ phase: "BAN_PICK", bans: [THRESH], allyBans: [THRESH], enemyBans: [], allies: [{ championId: JINX, role: "adc", me: false, hovering: false }, { championId: 0, role: "mid", me: true, hovering: false }], enemies: [] }),
    ...over,
  });

function start(state: AppState, prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(state, sampleSettings());
  bridge.getTierlist.mockResolvedValue(sampleTierlist({ entries: entries() }));
  prepare(bridge);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}
const choice = () => screen.findByRole("region", { name: "Ton choix" });
const rows = async () => within(await within(await choice()).findByRole("list", { name: "Champions à choisir" })).getAllByRole("button");
/** La liste entière est derrière « Tous », avec ses filtres. */
const openAll = async () => userEvent.click(within(await choice()).getByRole("button", { name: "Tous" }));
const named = async () => (await rows()).map((r) => r.textContent ?? "");

describe("état B : « Ton choix »", () => {
  it("champions de mon rôle par tier, sans les bannis ni les pris, avec tier, victoires et parties", async () => {
    start(picking());
    const list = await named();
    expect(list).toHaveLength(3);
    expect(list[0]).toMatch(new RegExp(`${names[AHRI]}.*53,0\\s%.*Tier S.*900 parties`));
    expect(list[1]).toContain(names[WUKONG]!);
    expect(list[2]).toContain(names[YASUO]!);
    // Pas de colonnes de build avant mon choix.
    expect(screen.queryByRole("region", { name: "Sorts et objets" })).not.toBeInTheDocument();
  });

  it("quatre conseils au plus ; la liste entière du rôle est à un clic, et l'on en revient", async () => {
    start(picking(), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: Array.from({ length: 7 }, (_, i) => tierEntry(2000 + i, "mid", { score: 9 - i, games: 900 })) })));
    expect(within(await choice()).getByRole("button", { name: "Méta" })).toHaveAttribute("aria-pressed", "true");
    expect(await named()).toHaveLength(4);
    await openAll();
    expect(await named()).toHaveLength(7);
    await userEvent.click(within(await choice()).getByRole("button", { name: "Méta" }));
    expect(await named()).toHaveLength(4);
  });

  it("les filtres de la liste entière ne changent pas les conseils", async () => {
    start(picking());
    await openAll();
    await userEvent.click(within(await choice()).getByRole("switch", { name: "Hors-méta" }));
    expect(await named()).toHaveLength(4);
    await userEvent.click(within(await choice()).getByRole("button", { name: "Méta" }));
    expect(await named()).toHaveLength(3);
  });

  it("la recherche est dans la liste entière et se vide en la quittant", async () => {
    start(picking());
    await openAll();
    await userEvent.type(within(await choice()).getByRole("searchbox"), names[YASUO]!.slice(0, 4));
    expect(await named()).toHaveLength(1);
    expect(within(await choice()).getByRole("slider", { name: "Maîtrise" })).toBeInTheDocument();
    await userEvent.click(within(await choice()).getByRole("button", { name: "Méta" }));
    expect(within(await choice()).queryByRole("searchbox")).toBeNull();
    await openAll();
    expect(within(await choice()).getByRole("searchbox")).toHaveValue("");
  });

  it("un clic montre le build dans HPL sans rien toucher dans le client", async () => {
    const bridge = start(picking());
    await userEvent.click((await rows())[1]!);
    expect(await screen.findByRole("main", { name: names[WUKONG]! })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retour à la sélection" })).toBeInTheDocument();
    for (const call of [bridge.importNow, bridge.chooseBuild, bridge.setRole]) expect(call).not.toHaveBeenCalled();
  });

  it("hors-méta et recherche", async () => {
    const bridge = start(picking());
    await openAll();
    await rows();
    await userEvent.click(within(await choice()).getByRole("switch", { name: "Hors-méta" }));
    expect(bridge.getTierlist).toHaveBeenLastCalledWith(null, "DIAMOND", null, null, true);
    expect(await named()).toHaveLength(4);
    await userEvent.type(within(await choice()).getByRole("searchbox", { name: "Rechercher un champion" }), names[YASUO]!.slice(0, 4));
    expect(await named()).toHaveLength(1);
    await userEvent.type(within(await choice()).getByRole("searchbox"), "zzz");
    expect(within(await choice()).getByText(/Aucun champion/)).toBeInTheDocument();
  });

  it("sans tier list : aucun winrate d'équipe, jamais 50 %", async () => {
    start(picking(), (b) => b.getTierlist.mockResolvedValue(sampleTierlist({ entries: [] })));
    const box = await choice();
    expect(await within(box).findByText("Pas assez de parties.")).toBeInTheDocument();
    await openAll();
    expect(within(box).getByText(/Aucun champion/)).toBeInTheDocument();
    expect(screen.getByText(/Il faut 3 champions choisis par équipe/)).toBeInTheDocument();
    for (const name of ["Ton équipe", "Équipe adverse"]) expect(screen.getByRole("list", { name }).closest("section")).not.toHaveTextContent("%");
  });

  it("champion survolé : toujours l'écran de choix, avec son build à portée", async () => {
    const state = picking({ selection: { gameId: 1, championId: AHRI, role: "mid", locked: false } });
    start(state);
    expect(await choice()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Voir le build de ${names[AHRI]}` })).toBeInTheDocument();
  });

  it("une fois le champion verrouillé : le build entre les deux équipes, plus de liste", async () => {
    const bridge = start(picking());
    await choice();
    act(() => bridge.emit(sampleState({ draft: sampleDraft() })));
    expect(await screen.findByRole("region", { name: "Champion" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Ton équipe" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Équipe adverse" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ton choix" })).not.toBeInTheDocument();
  });

  it("en ARAM, pas d'écran de choix", async () => {
    start(picking({ queueId: 450 }));
    expect(await screen.findByText("Choisis un champion.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ton choix" })).not.toBeInTheDocument();
  });
});

describe("état C : après mon choix", () => {
  const locked = (over: Partial<AppState> = {}) => sampleState({ draft: sampleDraft(), ...over });

  it("l'adversaire est écrit : celui du build, sinon celui reconnu en face", async () => {
    const stats = sampleState().stats!;
    start(locked({ stats: { ...stats, versus: { championId: DARIUS, games: 412 } } }));
    const versus = () => document.querySelector(".sx-vs")!.textContent;
    await vi.waitFor(() => expect(versus()).toBe(`vs ${names[DARIUS]}`));
    expect(screen.queryByRole("group", { name: "Adversaire" })).toBeNull();
  });

  it("un clic sur « vs » montre l'équipe adverse ; en choisir un le demande au cœur et referme", async () => {
    const enemies = [DARIUS, LEE, YASUO].map((championId) => ({ championId, role: null, me: false, hovering: false }));
    const bridge = start(locked({ draft: sampleDraft({ enemies }), opponent: DARIUS }));
    const versus = await screen.findByRole("button", { name: `vs ${names[DARIUS]}` });
    await userEvent.click(versus);
    const foes = within(screen.getByRole("group", { name: "Adversaire" }));
    expect(foes.getAllByRole("button")).toHaveLength(3);
    expect(foes.getByRole("button", { pressed: true })).toHaveAccessibleName(names[DARIUS]);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Adversaire" })).toBeNull();
    await userEvent.click(versus);
    await userEvent.click(screen.getByRole("button", { name: names[LEE] }));
    expect(bridge.setOpponent).toHaveBeenCalledExactlyOnceWith(LEE);
    expect(screen.queryByRole("group", { name: "Adversaire" })).toBeNull();
    expect(versus).toHaveFocus();
  });

  it("chrono en m:ss", async () => {
    start(locked({ draft: sampleDraft({ endsAtMs: Date.now() + 83_000 }) }));
    expect(await screen.findByRole("timer")).toHaveTextContent(/1:2[23]/);
  });
});

describe("état D et E", () => {
  it("rôle sans build : un seul message à la place du build", async () => {
    start(sampleState({ draft: sampleDraft(), stats: null, statsError: "no_data" }));
    expect(await screen.findByText("Pas assez de parties.")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Importer runes, sorts et objets" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Rôle" })).toBeInTheDocument();
  });

  it("sans libellés, le nom et l'illustration viennent du catalogue", async () => {
    start(sampleState({ draft: sampleDraft(), stats: null, labels: null, statsError: "no_data" }));
    await screen.findByText("Pas assez de parties.");
    expect(await screen.findByRole("heading", { name: names[AHRI]! })).toBeInTheDocument();
    await vi.waitFor(() => expect(document.querySelector(".scene img")).toHaveAttribute("src", expect.stringContaining("/champion/centered/Ahri_0.jpg")));
  });

  it("le fond montre le skin choisi dans le client", async () => {
    start(sampleState({ draft: sampleDraft({ mySkin: 14 }) }));
    await vi.waitFor(() => expect([...document.querySelectorAll(".scene img")].at(-1)).toHaveAttribute("src", expect.stringContaining("/champion/centered/Ahri_14.jpg")));
  });

  it("lancement : « Lancement de la partie » à la place du chrono", async () => {
    start(sampleState({ draft: sampleDraft({ phase: "GAME_STARTING" }) }));
    expect(await screen.findByRole("timer")).toHaveTextContent("Lancement");
    expect(screen.queryByRole("region", { name: "Ton choix" })).not.toBeInTheDocument();
  });
});

describe("bans", () => {
  const side = async (name: string) => within(await screen.findByRole("list", { name })).getAllByRole("listitem");

  it("cinq cases par équipe : les bannis dans l'ordre, puis des cases vides dites telles", async () => {
    start(picking({ draft: sampleDraft({ phase: "BAN_PICK", allyBans: [THRESH, LEE], enemyBans: [YASUO] }) }));
    const mine = await side("Bans de ton équipe");
    const theirs = await side("Bans adverses");
    expect(mine).toHaveLength(5);
    expect(theirs).toHaveLength(5);
    expect(mine[0]).toHaveTextContent(`${names[THRESH]} banni`);
    expect(mine[1]).toHaveTextContent(`${names[LEE]} banni`);
    expect(theirs[0]).toHaveTextContent(`${names[YASUO]} banni`);
    for (const li of [...mine.slice(2), ...theirs.slice(1)]) expect(li).toHaveTextContent("Pas de ban");
  });

  it("un banni de l'une ou l'autre équipe n'est pas à choisir", async () => {
    start(picking({ draft: sampleDraft({ phase: "BAN_PICK", allies: [], enemies: [], bans: [], allyBans: [WUKONG], enemyBans: [YASUO] }) }));
    const list = (await named()).join(" ");
    expect(list).not.toContain(names[WUKONG]!);
    expect(list).not.toContain(names[YASUO]!);
    expect(list).toContain(names[AHRI]!);
  });

  it("une case vide n'hérite pas du bloc « écran vide »", async () => {
    start(picking());
    for (const li of await side("Bans adverses")) expect(li).not.toHaveClass("empty");
  });

  it("les bans arrivent au fur et à mesure", async () => {
    const bridge = start(picking({ draft: sampleDraft({ phase: "BAN_PICK", allyBans: [], enemyBans: [] }) }));
    expect((await side("Bans adverses"))[0]).toHaveTextContent("Pas de ban");
    act(() => bridge.emit(picking({ draft: sampleDraft({ phase: "BAN_PICK", allyBans: [], enemyBans: [DARIUS] }) })));
    expect((await side("Bans adverses"))[0]).toHaveTextContent(`${names[DARIUS]} banni`);
  });
});

describe("curseur de maîtrise", () => {
  const slider = async () => within(await choice()).getByRole("slider", { name: "Maîtrise" });
  const mastery = (b: FakeBridge) =>
    b.getChampionMastery.mockResolvedValue([
      { championId: AHRI, level: 12, points: 200_000 },
      { championId: YASUO, level: 4, points: 20_000 },
    ]);

  it("vaut « Toutes » au départ, puis ne garde que les champions assez maîtrisés", async () => {
    start(picking(), mastery);
    await openAll();
    await rows();
    const input = await slider();
    await vi.waitFor(() => expect(input).toBeEnabled());
    expect(input).toHaveAttribute("aria-valuetext", "Toutes");
    expect(await named()).toHaveLength(3);
    fireEvent.change(input, { target: { value: "2" } });
    expect(input).toHaveAttribute("aria-valuetext", "Niveau 3 et plus");
    expect(await named()).toHaveLength(2);
    fireEvent.change(input, { target: { value: "5" } });
    expect(await named()).toHaveLength(1);
  });

  it("aucun champion à ce niveau : la phrase propose de baisser la maîtrise", async () => {
    start(picking(), (b) => b.getChampionMastery.mockResolvedValue([{ championId: LEE, level: 9, points: 9 }]));
    await openAll();
    await rows();
    const input = await slider();
    await vi.waitFor(() => expect(input).toBeEnabled());
    fireEvent.change(input, { target: { value: "1" } });
    expect(within(await choice()).getByText(/Aucun champion/)).toBeInTheDocument();
  });

  it("maîtrise illisible : curseur inactif, liste complète", async () => {
    start(picking(), (b) => b.getChampionMastery.mockRejectedValue(new Error("client fermé")));
    await openAll();
    expect(await named()).toHaveLength(3);
    expect(await slider()).toBeDisabled();
  });
});
