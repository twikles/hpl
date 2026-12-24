import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory, sampleTimeline } from "../../fixtures";
import type { MatchSummary } from "../../generated/MatchSummary";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { TimelineEvents } from "../../generated/TimelineEvents";
import { championAverages, phrase } from "./figures";
import { mission, missionGames } from "./mission";
import { moments, zone } from "./moments";

const ROLES = ["top", "jungle", "mid", "adc", "support"] as const;
type Player = Partial<MatchSummary["participants"][number]>;
/** Le joueur est au mid (place 2), son vis-à-vis à la place 7. */
function game(me: Player = {}, over: Partial<MatchSummary> = {}): MatchSummary {
  const base = sampleHistory(0, ME_PUUID).matches[0]!;
  const participants = base.participants.map((p, i) => ({
    ...p,
    puuid: i === 2 ? ME_PUUID : `x${i}`,
    role: ROLES[i % 5]!,
    teamId: i < 5 ? 100 : 200,
    championId: i === 2 ? 103 : p.championId,
    cs: 180,
    deaths: 3,
    visionScore: 40,
    controlWardsPlaced: 2,
    kills: 4,
    assists: 8,
    damage: 20000,
    ...(i === 2 ? me : {}),
  }));
  return { ...base, matchId: "EUW1_1", queueId: 420, remake: false, durationS: 1800, participants, ...over };
}

const kill = (s: number, killer: number | null, victim: number, assists: number[] = []) => ({ atMs: s * 1000, killer, victim, assists, x: 7400, y: 7400 });
const objective = (s: number, kind: "dragon" | "baron" | "grubs", teamId: number, players: number[]) => ({ atMs: s * 1000, kind, teamId, players, x: 9800, y: 4400 });
/** Tout le monde à la base bleue, sauf `me` (place 2) à l'endroit dit. */
const standing = (x: number, y: number): [number, number][][] => Array.from({ length: 10 }, (_, i) => Array.from({ length: 31 }, () => (i === 2 ? [x, y] : [600, 600]) as [number, number]));
function timeline(events: Partial<TimelineEvents> = {}): MatchTimeline {
  return { ...sampleTimeline(), events: { kills: [], objectives: [], wards: Array.from({ length: 10 }, () => []), positions: standing(2000, 11000), ...events } };
}
const wardsAt = (...ms: number[]) => Array.from({ length: 10 }, (_, i) => (i === 2 ? ms : []));
const found = (data: MatchTimeline) => moments(game(), data, ME_PUUID)!;
const kinds = (data: MatchTimeline) => found(data).map((m) => m.kind);

describe("moments clés : règles", () => {
  it("une mort sans balise posée dans les 90 s est un moment ; avec balise, non", () => {
    const kills = [kill(400, 7, 2)];
    expect(kinds(timeline({ kills }))).toEqual(["blindDeath"]);
    expect(found(timeline({ kills }))[0]).toMatchObject({ good: false, killer: 7, sinceWardS: null });
    expect(kinds(timeline({ kills, wards: wardsAt(340_000) }))).toEqual([]);
    expect(found(timeline({ kills, wards: wardsAt(100_000) }))[0]).toMatchObject({ kind: "blindDeath", sinceWardS: 300 });
  });

  it("les toutes premières secondes de jeu ne demandent pas de balise", () => {
    expect(kinds(timeline({ kills: [kill(90, 7, 2)] }))).toEqual([]);
  });

  it("un duel gagné seul contre son vis-à-vis", () => {
    expect(kinds(timeline({ kills: [kill(700, 2, 7)] }))).toEqual(["duelWon"]);
    expect(kinds(timeline({ kills: [kill(700, 2, 7, [1])] }))).toEqual([]);
  });

  it("un combat gagné ou perdu auquel le joueur a pris part", () => {
    const won = [kill(900, 0, 5), kill(905, 2, 6), kill(915, 1, 8)];
    const [fight] = found(timeline({ kills: won }));
    expect(fight).toMatchObject({ kind: "fightWon", good: true, ours: 3, theirs: 0 });
    // Sans le joueur : ce n'est pas son moment.
    expect(kinds(timeline({ kills: [kill(900, 0, 5), kill(905, 0, 6), kill(915, 1, 8)] }))).toEqual([]);
    expect(kinds(timeline({ kills: [kill(900, 5, 0), kill(905, 6, 2), kill(915, 8, 1)], wards: wardsAt(880_000) }))).toEqual(["fightLost"]);
  });

  it("la carte : participants au lieu de l'événement, joueur et vis-à-vis à la minute la plus proche", () => {
    const data = timeline({ kills: [kill(400, 6, 2)] });
    data.events!.positions = standing(3000, 3000);
    const [death] = found(data);
    expect(death!.pins.slice(0, 2)).toEqual([
      { player: 2, x: 7400, y: 7400, exact: true },
      { player: 6, x: 7400, y: 7400, exact: true },
    ]);
    // Le vis-à-vis (place 7) n'a pas pris part : sa position à la minute près.
    expect(death!.pins[2]).toEqual({ player: 7, x: 600, y: 600, exact: false });
    data.events!.positions = [];
    expect(found(data)[0]!.pins).toHaveLength(2);
  });

  it("objectif : « sans toi » seulement si ta position le montre ; les larves ne comptent pas", () => {
    const objectives = [objective(1000, "dragon", 200, [5, 6])];
    expect(found(timeline({ objectives }))[0]).toMatchObject({ kind: "objectiveLost", away: true, myZone: "top" });
    expect(found(timeline({ objectives, positions: standing(9500, 4600) }))[0]).toMatchObject({ kind: "objectiveLost", away: false });
    expect(found(timeline({ objectives, positions: [] }))[0]).toMatchObject({ kind: "objectiveLost", away: false, myZone: null });
    expect(kinds(timeline({ objectives: [objective(1500, "baron", 100, [0, 2])] }))).toEqual(["objectiveTaken"]);
    expect(kinds(timeline({ objectives: [objective(1500, "baron", 100, [0, 1])] }))).toEqual([]);
    expect(kinds(timeline({ objectives: [objective(400, "grubs", 200, [5])] }))).toEqual([]);
  });

  it("quatre moments au plus, dans l'ordre du temps, avec le bon et le mauvais", () => {
    const kills = [kill(300, 7, 2), kill(500, 7, 2), kill(700, 7, 2), kill(900, 7, 2), kill(1100, 7, 2), kill(1300, 2, 7)];
    const list = found(timeline({ kills }));
    expect(list).toHaveLength(4);
    expect(list.map((m) => m.atMs)).toEqual([...list.map((m) => m.atMs)].sort((a, b) => a - b));
    expect(list.some((m) => m.good)).toBe(true);
  });

  it("une chronologie sans événements (ancienne) ne donne rien à inventer", () => {
    expect(moments(game(), sampleTimeline(), ME_PUUID)).toBeNull();
    expect(moments({ ...game(), queueId: 450 }, timeline(), ME_PUUID)).toBeNull();
  });

  it("nomme la zone de la carte", () => {
    expect(zone(7400, 7400)).toBe("mid");
    expect(zone(900, 9000)).toBe("top");
    expect(zone(9000, 900)).toBe("bot");
    expect(zone(5000, 10000)).toBe("riverTop");
    expect(zone(10000, 4800)).toBe("riverBot");
    expect(zone(500, 500)).toBe("base");
    expect(zone(3800, 7800)).toBe("jungle");
  });
});

/** Dix parties, la plus récente en tête comme l'historique. */
const ten = (me: (i: number) => Player) => Array.from({ length: 10 }, (_, i) => game(me(i), { matchId: `EUW1_${100 - i}`, gameCreation: 1000 - i }));

describe("ta prochaine mission", () => {
  it("retient le défaut le plus fréquent des dix dernières parties, et les montre dans l'ordre", () => {
    const next = mission(ten((i) => ({ deaths: i < 7 ? 9 : 2, controlWardsPlaced: i < 4 ? 0 : 2 })), ME_PUUID)!;
    expect(next).toMatchObject({ id: "deaths", missed: 7, of: 10 });
    expect(next.games.map((g) => g.value)).toEqual([2, 2, 2, 9, 9, 9, 9, 9, 9, 9]);
    expect(next.games.at(-1)!.missed).toBe(true);
  });

  it("rien de fréquent, ou trop peu de parties : pas de mission", () => {
    expect(mission(ten((i) => ({ deaths: i < 2 ? 9 : 2 })), ME_PUUID)).toBeNull();
    expect(mission(ten(() => ({ deaths: 9 })).slice(0, 3), ME_PUUID)).toBeNull();
  });

  it("ne compte ni l'ARAM, ni les annulées, ni les parties éclair", () => {
    const games = ten(() => ({ deaths: 9 })).map((g, i) => (i < 6 ? { ...g, queueId: 450 } : g));
    expect(mission(games, ME_PUUID)).toBeNull();
  });
});

describe("mission : les morts avant 10 minutes", () => {
  const history = ten(() => ({ deaths: 2 }));
  const early = (values: number[], pending = false) => ({ games: values.map((deaths, i) => ({ matchId: `EUW1_${100 - i}`, deaths })), pending });
  /** La partie montrée : la plus récente. */
  const now = "EUW1_100";

  it("demande les dix parties que la mission regarde", () => {
    const games = [...history, game({}, { matchId: "URF", queueId: 900, gameCreation: 5000 }), game({}, { matchId: "RMK", remake: true, gameCreation: 5000 })];
    expect(missionGames(games)).toEqual(history.map((m) => m.matchId).reverse());
  });

  it("la prend quand elle est la plus parlante, avec ses dix barres", () => {
    const next = mission(history, ME_PUUID, early([1, 0, 2, 1, 1, 0, 1, 3, 1, 1]), now)!;
    expect(next).toMatchObject({ id: "early", missed: 8, of: 10 });
    expect(next.games.map((g) => g.value)).toEqual([1, 1, 3, 1, 0, 1, 1, 2, 0, 1]);
  });

  it("il faut au moins la moitié des parties", () => {
    expect(mission(history, ME_PUUID, early([1, 1, 1, 1, 0, 0, 0, 0, 0, 0]), now)).toBeNull();
    expect(mission(history, ME_PUUID, early([1, 1, 1, 1, 1, 0, 0, 0, 0, 0]), now)!.id).toBe("early");
  });

  it("et que cette partie ou la tendance récente le justifie", () => {
    // Ni cette partie, ni deux des trois dernières : de l'histoire ancienne.
    expect(mission(history, ME_PUUID, early([0, 0, 1, 1, 1, 1, 1, 0, 0, 0]), now)).toBeNull();
    // Cette partie seule suffit, la tendance seule aussi.
    expect(mission(history, ME_PUUID, early([1, 0, 0, 1, 1, 1, 1, 0, 0, 0]), now)!.id).toBe("early");
    expect(mission(history, ME_PUUID, early([0, 1, 1, 1, 1, 1, 0, 0, 0, 0]), now)!.id).toBe("early");
  });

  it("n'écrase pas les autres : à égalité ou moins fréquente, elles passent devant", () => {
    const deaths = ten(() => ({ deaths: 9 }));
    expect(mission(deaths, ME_PUUID, early([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]), now)!.id).toBe("deaths");
    expect(mission(deaths, ME_PUUID, early([1, 1, 1, 1, 1, 1, 0, 0, 0, 0]), now)!.id).toBe("deaths");
  });

  it("tant que les chronologies manquent, la mission actuelle reste", () => {
    const deaths = ten((i) => ({ deaths: i < 7 ? 9 : 2 }));
    expect(mission(deaths, ME_PUUID, early([1, 1, 1, 1, 1, 1], true), now)!.id).toBe("deaths");
    expect(mission(deaths, ME_PUUID, null, now)!.id).toBe("deaths");
  });
});

describe("contre ta moyenne sur ce champion", () => {
  it("compare aux autres parties sur le même champion", () => {
    const current = game({ cs: 300, deaths: 8 }, { matchId: "EUW1_200" });
    const table = championAverages(current, [current, ...ten(() => ({ cs: 180, deaths: 4 }))], ME_PUUID)!;
    expect(table.games).toBe(10);
    expect(table.rows.find((r) => r.id === "cs")).toMatchObject({ mine: 10, average: 6, above: true, good: true });
    expect(table.rows.find((r) => r.id === "deaths")).toMatchObject({ mine: 8, average: 4, above: true, good: false });
    expect(table.rows.find((r) => r.id === "vision")).toMatchObject({ above: null, good: null });
  });

  it("moins de trois parties sur le champion : rien", () => {
    const current = game({}, { matchId: "EUW1_200" });
    expect(championAverages(current, [current, ...ten(() => ({ championId: 1 }))], ME_PUUID)).toBeNull();
  });
});

describe("phrase de résumé", () => {
  it("sonne juste en victoire comme en défaite, et se tait sans fait net", () => {
    const even = { deaths: 5, assists: 2 };
    expect(phrase(game({ win: true, ...even }), ME_PUUID, 900)).toBe("laneWon");
    expect(phrase(game({ win: false, ...even }), ME_PUUID, 900)).toBe("laneWonLost");
    expect(phrase(game({ win: true, ...even }), ME_PUUID, -900)).toBe("cameBack");
    expect(phrase(game({ win: false, ...even }), ME_PUUID, -900)).toBe("laneLost");
    expect(phrase(game({ win: false, deaths: 11, assists: 2 }), ME_PUUID, 0)).toBe("deaths");
    expect(phrase(game({ win: true, deaths: 1 }), ME_PUUID, null)).toBe("fewDeaths");
    expect(phrase(game({ win: true, deaths: 5, kills: 1, assists: 1 }), ME_PUUID, null)).toBeNull();
  });
});

describe("or d'avance d'un duel gagné", () => {
  it("est lu avant l'élimination, pas sur l'image qui la compte déjà", () => {
    const data = timeline({ kills: [kill(700, 2, 7)] });
    data.gold = Array.from({ length: 10 }, (_, i) => Array.from({ length: 31 }, (_, m) => m * 400 + (i === 2 && m >= 12 ? 300 : 0)));
    expect(found(data)[0]).toMatchObject({ kind: "duelWon", goldAhead: 0 });
  });
});
