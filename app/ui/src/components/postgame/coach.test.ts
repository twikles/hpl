import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory, sampleTimeline } from "../../fixtures";
import type { KillEvent } from "../../generated/KillEvent";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import type { ObjectiveEvent } from "../../generated/ObjectiveEvent";
import { duelTip, nextTime, takeaways, whyItMattered, type Game } from "./coach";
import type { Moment } from "./moments";

const match = sampleHistory(0, ME_PUUID).matches[0]!;
const me = match.participants.findIndex((p) => p.puuid === ME_PUUID);
const team = match.participants[me]!.teamId;
const foe = match.participants.findIndex((p) => p.teamId !== team && p.role === match.participants[me]!.role);
const enemies = match.participants.flatMap((p, i) => (p.teamId !== team ? [i] : []));
const names = (i: number) => `J${i}`;
/** Les nombres portent des espaces insécables. */
const plain = (s: string | null) => s?.replace(/\s/g, " ") ?? null;

const ten = <T>(f: (i: number) => T) => Array.from({ length: 10 }, (_, i) => f(i));
const flat = (per: (i: number) => number) => ten((i) => Array.from({ length: 31 }, (_, m) => m * per(i)));
function game(over: { kills?: KillEvent[]; objectives?: ObjectiveEvent[]; wards?: number[][]; gold?: number[][]; cs?: number[][]; damage?: number[][]; role?: string } = {}): Game {
  const data: MatchTimeline = {
    ...sampleTimeline(),
    gold: over.gold ?? flat(() => 400),
    cs: over.cs ?? flat(() => 6),
    damage: over.damage ?? flat(() => 500),
    events: { kills: over.kills ?? [], objectives: over.objectives ?? [], wards: over.wards ?? ten(() => []), positions: ten(() => Array.from({ length: 31 }, (): [number, number] => [7400, 7400])) },
  };
  const participants = match.participants.map((p, i) => (!over.role ? p : i === me || i === foe ? { ...p, role: over.role as never } : p.role === over.role ? { ...p, role: null } : p));
  return { match: { ...match, durationS: 1800, participants }, data, me, name: names };
}
const death = (atMs: number, assists: number[] = []): KillEvent => ({ atMs, killer: foe, victim: me, assists, x: 7400, y: 7400 });
const moment = (over: Partial<Moment>): Moment => ({ atMs: 370_000, kind: "blindDeath", good: false, x: 5000, y: 10_000, pins: [], myZone: null, killer: foe, sinceWardS: null, ...over });
/** Écart d'or : mon équipe perd `n` après la minute 6. */
const swing = (n: number) => ten((i) => Array.from({ length: 31 }, (_, m) => m * 400 + (i === enemies[0] && m > 6 ? n : 0)));

describe("pourquoi un moment a compté", () => {
  it("cite l'objectif qui suit et l'or perdu", () => {
    const g = game({ gold: swing(800), objectives: [{ atMs: 420_000, kind: "dragon", teamId: team === 100 ? 200 : 100, players: [], x: 0, y: 0 }] });
    expect(whyItMattered(g, moment({}))).toBe("50 s plus tard : Dragon pour l'équipe adverse. Dans les 3 minutes, ton équipe a perdu 800 or d'écart.");
  });
  it("ne dit rien quand les données ne montrent rien", () => {
    expect(whyItMattered(game(), moment({}))).toBeNull();
  });
});

describe("quoi faire la prochaine fois", () => {
  it("à plusieurs sur toi", () => {
    const g = game({ kills: [death(370_000, [enemies[1]!, enemies[2]!])] });
    expect(plain(nextTime(g, moment({})))).toBe("Ils étaient 3 sur toi à 6 min dans la rivière : n'avance pas sans un allié à côté.");
  });
  it("contre un adversaire plus riche", () => {
    const gold = flat((i) => (i === foe ? 600 : 400));
    expect(plain(nextTime(game({ gold, kills: [death(370_000)] }), moment({})))).toBe(`À 6 min, J${foe} avait 1,2 k or de plus que toi : ne l'affronte pas seul.`);
  });
  it("sans balise, selon le rôle", () => {
    expect(plain(nextTime(game({ kills: [death(370_000)], role: "mid" }), moment({})))).toBe("Vers 6 min, pose une balise avant d'avancer dans la rivière.");
    expect(plain(nextTime(game({ kills: [death(370_000)], role: "support" }), moment({})))).toBe("En support, garde une balise pour l'entrée avant d'aller dans la rivière vers 6 min.");
  });
  it("un moment sans balise conseille toujours la balise, même à 90 s pile", () => {
    expect(plain(nextTime(game({ kills: [death(370_000)], role: "mid" }), moment({ sinceWardS: 90 })))).toBe("Vers 6 min, pose une balise avant d'avancer dans la rivière.");
  });
  it("duel gagné : enchaîner", () => {
    const won = moment({ kind: "duelWon", good: true, x: 7400, y: 7400, atMs: 700_000 });
    expect(plain(nextTime(game(), won))).toBe("Après ce duel au milieu à 11 min, pousse la vague puis rentre dépenser ton or.");
    const then = game({ objectives: [{ atMs: 730_000, kind: "dragon", teamId: team, players: [me], x: 0, y: 0 }] });
    expect(plain(nextTime(then, won))).toBe("Tu as enchaîné avec Dragon à 12 min : refais ce geste après chaque élimination.");
  });
  it("n'attribue pas au joueur un objectif pris sans lui", () => {
    const without = game({ objectives: [{ atMs: 730_000, kind: "dragon", teamId: team, players: [], x: 0, y: 0 }] });
    expect(plain(nextTime(without, moment({ kind: "duelWon", good: true, x: 7400, y: 7400, atMs: 700_000 })))).not.toContain("enchaîné");
  });
  it("l'or d'avance de l'adversaire est lu avant l'élimination", () => {
    const gold = ten((i) => Array.from({ length: 31 }, (_, m) => m * 400 + (i === foe && m > 6 ? 900 : 0)));
    expect(plain(nextTime(game({ gold, kills: [death(400_000)] }), moment({ atMs: 400_000 })))).not.toContain("or de plus");
  });
  it("les alliés morts ou mal situés ne comptent pas comme loin", () => {
    const lost = moment({ kind: "fightLost", atMs: 1_200_000, ours: 1, theirs: 3, x: 1000, y: 1000 });
    const mates = match.participants.flatMap((p, i) => (p.teamId === team && i !== me ? [i] : []));
    const dead = game({ kills: mates.slice(0, 3).map((i) => ({ atMs: 1_180_000, killer: foe, victim: i, assists: [], x: 0, y: 0 })) });
    expect(plain(nextTime(dead, lost))).not.toContain("alliés étaient loin");
    const moving = game();
    for (const i of mates) moving.data.events!.positions[i]![21] = [1100, 1100];
    expect(plain(nextTime(moving, lost))).not.toContain("alliés étaient loin");
  });
  it("position inconnue : ne dit pas que le joueur était là", () => {
    const lost = moment({ kind: "objectiveLost", atMs: 1_025_000, objective: "dragon", away: false, myZone: null });
    expect(plain(nextTime(game(), lost))).toBe("Dragon perdu à 17 min : place-toi près de la fosse une minute avant, avec de la vision.");
  });
  it("combat perdu : retard ou alliés loin", () => {
    const lost = moment({ kind: "fightLost", atMs: 1_200_000, ours: 1, theirs: 3, x: 1000, y: 1000 });
    const behind = flat((i) => (match.participants[i]!.teamId === team ? 300 : 400));
    expect(plain(nextTime(game({ gold: behind }), lost))).toBe("À 20 min ton équipe avait 10,0 k or de retard : refuse ce combat et défends sous tes tourelles.");
    expect(plain(nextTime(game(), lost))).toBe("4 alliés étaient loin à 20 min : n'engage qu'une fois l'équipe réunie.");
    expect(plain(nextTime(game(), { ...lost, x: 7400, y: 7400 }))).toBe("1 contre 3 au milieu à 20 min : attends un meilleur moment pour engager.");
  });
  it("objectif perdu loin ou sur place, et objectif pris", () => {
    const lost = moment({ kind: "objectiveLost", atMs: 1_025_000, objective: "dragon", away: true, x: 9800, y: 4400 });
    expect(plain(nextTime(game(), lost))).toBe("Dragon à 17 min : pousse ta vague vers 16 min puis rejoins la fosse.");
    expect(plain(nextTime(game(), { ...lost, away: false, myZone: "riverBot" }))).toBe("Tu étais là pour Dragon à 17 min : n'engage pas sans vision de la fosse.");
    expect(plain(nextTime(game(), moment({ kind: "objectiveTaken", good: true, atMs: 1_025_000, objective: "dragon" })))).toBe("Dragon pris à 17 min : rentre dépenser ton or avant le suivant.");
  });
});

describe("duel à l'instant choisi", () => {
  it("donne l'écart le plus parlant et comment le combler", () => {
    const cs = flat((i) => (i === foe ? 9 : 6));
    expect(plain(duelTip(game({ cs, role: "mid" }), 600_000))).toBe(`30 sbires de retard sur J${foe} à 10:00 : ne rate pas une vague avant de bouger.`);
    expect(plain(duelTip(game({ cs, role: "jungle" }), 600_000))).toBe(`30 sbires de retard sur J${foe} à 10:00 : reprends tes camps dès leur retour.`);
    expect(plain(duelTip(game({ kills: [death(100_000), death(200_000)] }), 600_000))).toBe(`Tu es mort 2 fois de plus que J${foe} : joue la prochaine vague près de ta tourelle.`);
    expect(plain(duelTip(game({ damage: flat((i) => (i === foe ? 900 : 500)) }), 600_000))).toBe(`J${foe} a infligé 4,0 k dégâts de plus : frappe quand il s'avance sur un sbire.`);
    expect(plain(duelTip(game({ wards: ten((i) => (i === foe ? [1, 2, 3, 4] : [])) }), 600_000))).toBe(`4 balises de moins que J${foe} : reposes-en une à chaque retour à la base.`);
  });
  it("pas de farm pour le support, pas de sbire pour le jungler", () => {
    const cs = flat((i) => (i === foe ? 9 : 6));
    const gold = flat((i) => (i === foe ? 600 : 400));
    expect(duelTip(game({ cs, gold, role: "support" }), 600_000)).toBeNull();
    const damage = flat((i) => (i === foe ? 900 : 500));
    expect(plain(duelTip(game({ damage, role: "jungle" }), 600_000))).toBe(`J${foe} a infligé 4,0 k dégâts de plus : après tes camps, rejoins les combats.`);
  });
  it("dit l'avance à garder, ou rien si le duel est égal ou trop tôt", () => {
    expect(plain(duelTip(game({ cs: flat((i) => (i === me ? 9 : 6)) }), 600_000))).toBe(`30 sbires d'avance sur J${foe} à 10:00 : garde ce rythme.`);
    expect(duelTip(game(), 600_000)).toBeNull();
    expect(duelTip(game({ cs: flat((i) => (i === foe ? 12 : 6)) }), 60_000)).toBeNull();
  });
});

describe("à retenir", () => {
  it("les larves ne sont pas des objectifs manqués, et les morts avant 2:00 n'ont pas à être balisées", () => {
    const enemy = team === 100 ? 200 : 100;
    const grubs = [1000, 1300].map((s) => ({ atMs: s * 1000, kind: "grubs" as const, teamId: enemy, players: [], x: 1000, y: 1000 }));
    const found = takeaways(game({ objectives: grubs, kills: [death(60_000), death(90_000), death(700_000)] }));
    expect(found.improve.map((i) => i.text).join()).not.toMatch(/objectifs|sans balise/);
  });
  it("sans balise : à partir de trois morts, et seulement si elles sont la majorité", () => {
    const said = (kills: number[], wards: number[] = []) => takeaways(game({ kills: kills.map((s) => death(s * 1000)), wards: ten(() => wards.map((s) => s * 1000)) })).improve.some((i) => i.text.includes("sans balise"));
    expect(said([700, 900])).toBe(false);
    expect(said([700, 900, 1100])).toBe(true);
    expect(said([700, 900, 1100, 1300, 1400, 1500, 1600], [1290, 1390, 1490, 1590])).toBe(false);
  });

  it("un point fort et au plus deux axes, avec chiffre et instant", () => {
    const enemy = team === 100 ? 200 : 100;
    const found = takeaways(
      game({
        kills: [death(200_000), death(400_000), death(900_000)],
        objectives: [1000, 1300].map((s) => ({ atMs: s * 1000, kind: "dragon" as const, teamId: enemy, players: [], x: 1000, y: 1000 })),
        cs: flat((i) => (i === me ? 9 : 6)),
      }),
    );
    expect(found.strength?.text).toBe("90 sbires d'avance sur ton vis-à-vis à 30:00.");
    expect(found.improve.map((t) => t.text)).toEqual([
      "3 morts sans balise récente : pose-en une avant d'avancer.",
      "2 morts avant 10 min : joue prudemment le début de partie.",
    ]);
    expect(found.improve.map((t) => t.atMs)).toEqual([200_000, 200_000]);
  });
  it("aucune mort tôt, objectifs sans toi, et rien quand rien ne ressort", () => {
    const enemy = team === 100 ? 200 : 100;
    const found = takeaways(game({ objectives: [1000, 1300].map((s) => ({ atMs: s * 1000, kind: "baron" as const, teamId: enemy, players: [], x: 1000, y: 1000 })) }));
    expect(found.strength?.text).toBe("Aucune mort avant 10 min.");
    expect(found.improve.map((t) => t.text)).toEqual(["2 objectifs adverses pris sans toi : rapproche-toi une minute avant."]);
    expect(takeaways(game({ kills: [death(200_000)], wards: ten(() => [180_000]) }))).toEqual({ strength: null, improve: [] });
  });
});
