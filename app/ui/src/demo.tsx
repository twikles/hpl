// Harnais de démo (dev uniquement, servi par `npm run dev` sur /demo.html) :
// l'UI avec un faux Bridge et des données réalistes.
// Scénarios : ?scenario=selection|loading|nodata|disconnected|waiting.
// Onglet de départ : ?tab=selection|profile|history|collection|settings (profil :
// ?profile=ok|loading|error|noid ; ?open=1 ouvre la première partie).
// Touche « c » : change de champion (fondu de la splash art).
import "./main-styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import OverlayEdit from "./overlay/OverlayEdit";
import demoCollection from "./demo-collection.json";
import { BridgeContext, type Bridge } from "./bridge";
import { withUsualSuites } from "./components/build/builds";
import type { Role } from "./generated/Role";
import type { Collection } from "./generated/Collection";
import type { SeasonStats } from "./generated/SeasonStats";
import type { Tab } from "./tabs";
import {
  sampleCatalog,
  sampleDetails,
  sampleDuo,
  sampleKit,
  sampleSouls, sampleStudio, sampleStudioOverview, sampleChampionPlayers, sampleProBuilds, sampleProList, sampleSynergies,
  sampleHistory,
  sampleHome,
  sampleLadder,
  sampleLiveGame,
  sampleLiveDetails,
  samplePatchChanges,
  sampleRotation, sampleDamageMix,
  sampleTierlist,
  sampleLabels,
  sampleLp, sampleMatchRanks, sampleTimeline,
  sampleProfile,
  sampleRecap,
  sampleSettings,
  sampleState,
  sampleStats,
  sampleDraft, sampleMastery, sampleRecordings,
} from "./fixtures";
import type { AppState } from "./generated/AppState";
import type { ProBuild } from "./generated/ProBuild";

const params = new URLSearchParams(location.search);
// Mes parties et ma note contre Zed (`bilan=score` : sans note).
if (params.has("bilan")) {
  localStorage.setItem("hpl.duels.puuid-me", JSON.stringify(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`EUW1_${i}`, [238, i < 7 ? 1 : 0, i]]))));
  localStorage.setItem("hpl.duelNotes", JSON.stringify(params.get("bilan") === "score" ? {} : { "103:238": "Garde ton charme pour son ultime" }));
}
const scenario = params.get("scenario") ?? "selection";
const tab = (params.get("tab") ?? "selection") as Tab;
const profileMode = params.get("profile") ?? "ok";
const wait = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
// Sélection fictive : champions et positions seulement ; `?left=` règle le compte à rebours.
const demoStats = () => {
  const s = sampleStats();
  const page = s.runes.value;
  s.builds = [
    { runes: page, core: s.coreItems.value, games: 4210, winRate: 0.561 },
    { runes: { ...page, primaryStyleId: 8100, perkIds: [8128, 8139, 8138, 8135, 8226, 8237] }, core: [3089, 6655, 4645], games: 912, winRate: 0.487 },
    { runes: page, core: [3089, 4645, 6655], games: 38, winRate: 0.612 },
  ];
  s.coreBaseline = 0.53;
  s.coreVariants = [
    { value: s.coreItems.value, games: 4210, winRate: 0.531 },
    { value: [6655, 3157, 3089], games: 2280, winRate: 0.524 },
    { value: [6655, 4645, 3157], games: 1130, winRate: 0.542 },
  ];
  return s;
};
/** Le même build, contre un adversaire : sa suite d'abord, puis les habituelles. */
const demoDuel = (championId: number) => {
  const s = demoStats();
  const core = { value: [3157, 6655, 3089], games: 46, winRate: 0.548 };
  const duel = { ...s, versus: { championId, games: 120 }, startItems: { ...s.startItems, value: [1055, 2003] }, coreItems: core, coreVariants: [core], builds: [] };
  return withUsualSuites(duel, s);
};
// Les libellés des fixtures portent une version d'images inexistante sur le CDN.
const demoLabels = () => {
  const labels = JSON.parse(JSON.stringify(sampleLabels()).replaceAll("26.24.1", "16.24.1")) as ReturnType<typeof sampleLabels>;
  labels.runeNames[8128] = "Moisson noire";
  return labels;
};
const demoDraft = () => {
  const draft = sampleDraft({ endsAtMs: Date.now() + Number(params.get("left") ?? 24) * 1000 });
  // `?skin=14` : skin choisi.
  if (params.has("skin")) draft.mySkin = Number(params.get("skin"));
  // `?foe=0` : aucun ennemi verrouillé.
  return params.get("foe") === "0" ? { ...draft, enemies: draft.enemies.map((p) => ({ ...p, championId: 0 })) } : draft;
};
const states: Record<string, AppState> = {
  selection: sampleState({
    draft: demoDraft(),
    stats: demoStats(),
    labels: demoLabels(),
    lastImport: { atMs: Date.now() - 2000, result: { runes: "ok", spells: "ok", items: "ok" } },
  }),
  loading: sampleState({ stats: null, loading: true, draft: demoDraft() }),
  nodata: sampleState({ stats: null, statsError: "no_data", draft: demoDraft() }),
  early: sampleState({
    selection: null, stats: null, labels: null,
    draft: sampleDraft({ phase: "BAN_PICK", endsAtMs: Date.now() + 27000, allies: sampleDraft().allies.map((p, i) => ({ ...p, championId: i === 1 ? 64 : 0, hovering: i === 1 })), enemies: sampleDraft().enemies.map((p) => ({ ...p, championId: 0 })) }),
  }),
  picking: sampleState({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK", myTurn: true, endsAtMs: Date.now() + 27000, allies: sampleDraft().allies.map((p) => (p.me ? { ...p, championId: 0 } : p)) }) }),
  // Les états du choix, au début et en cours ; à voir avec `&mid=1`.
  ban0: sampleState({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK", endsAtMs: Date.now() + 27000, allyBans: [157, 555], enemyBans: [875], bans: [157, 555, 875], allies: sampleDraft().allies.map((p) => ({ ...p, championId: 0 })), enemies: sampleDraft().enemies.map((p) => ({ ...p, championId: 0 })) }) }),
  pick1: sampleState({ selection: null, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK", myTurn: true, endsAtMs: Date.now() + 27000, allies: sampleDraft().allies.map((p, i) => ({ ...p, championId: i < 2 ? p.championId : 0 })), enemies: sampleDraft().enemies.map((p, i) => ({ ...p, championId: i === 0 || i === 2 ? p.championId : 0 })) }) }),
  runes: sampleState({ stats: { ...sampleStats(), runeVariants: [[8112, 0.53, 4210], [8214, 0.51, 2100], [8229, 0.55, 900]].map(([key, winRate, games]) => ({ value: { ...sampleStats().runes.value, perkIds: [key!, ...sampleStats().runes.value.perkIds.slice(1)] }, winRate: winRate!, games: games! })) } }),
  etiquettes: sampleState({ queueId: 440, draft: sampleDraft({ allies: sampleDraft().allies.map((p, i) => ({ ...p, familiarity: i === 1 ? "firstTime" : i === 2 ? "rare" : undefined })) }) }),
  hover: sampleState({ selection: { ...sampleState().selection!, locked: false }, stats: null, labels: null, draft: sampleDraft({ phase: "BAN_PICK", myTurn: true, endsAtMs: Date.now() + 27000, allies: sampleDraft().allies.map((p, i) => ({ ...p, championId: i < 3 ? p.championId : 0, hovering: i === 2 })), enemies: sampleDraft().enemies.map((p, i) => ({ ...p, championId: i === 0 || i === 2 ? p.championId : 0 })) }) }),
  disconnected: sampleState({ lcu: "disconnected", selection: null, stats: null, labels: null }),
  waiting: sampleState({ lcu: "connected", selection: null, stats: null, labels: null }),
  idle: sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null }),
  recap: sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null }),
};

// Les trois autres arbres, pour la grille des runes.
const moreTrees: Record<number, number[][]> = {
  8000: [[8005, 8008, 8021, 8010], [9101, 9111, 8009], [9104, 9105, 9103], [8014, 8017, 8299]],
  8400: [[8437, 8439, 8465], [8446, 8463, 8401], [8429, 8444, 8473], [8451, 8453, 8242]],
  8300: [[8351, 8360, 8369], [8306, 8304, 8321], [8313, 8352, 8345], [8347, 8410, 8316]],
};
const moreIcons: Record<number, string> = {
  9101: "Styles/Precision/AbsorbLife/AbsorbLife.png", 9103: "Styles/Precision/LegendBloodline/LegendBloodline.png", 9105: "Styles/Precision/LegendHaste/LegendHaste.png", 8401: "Styles/Resolve/MirrorShell/MirrorShell.png", 8306: "Styles/Inspiration/HextechFlashtraption/HextechFlashtraption.png", 8304: "Styles/Inspiration/MagicalFootwear/MagicalFootwear.png", 8313: "Styles/Inspiration/PerfectTiming/PerfectTiming.png", 8352: "Styles/Inspiration/TimeWarpTonic/TimeWarpTonic.png", 8410: "Styles/Resolve/ApproachVelocity/ApproachVelocity.png",
  8005: "Styles/Precision/PressTheAttack/PressTheAttack.png", 8008: "Styles/Precision/LethalTempo/LethalTempoTemp.png", 8021: "Styles/Precision/FleetFootwork/FleetFootwork.png", 8010: "Styles/Precision/Conqueror/Conqueror.png",
  9111: "Styles/Precision/Triumph.png", 8009: "Styles/Precision/PresenceOfMind/PresenceOfMind.png", 9104: "Styles/Precision/LegendAlacrity/LegendAlacrity.png", 8014: "Styles/Precision/CoupDeGrace/CoupDeGrace.png", 8017: "Styles/Precision/CutDown/CutDown.png", 8299: "Styles/Sorcery/LastStand/LastStand.png",
  8437: "Styles/Resolve/GraspOfTheUndying/GraspOfTheUndying.png", 8439: "Styles/Resolve/VeteranAftershock/VeteranAftershock.png", 8465: "Styles/Resolve/Guardian/Guardian.png", 8446: "Styles/Resolve/Demolish/Demolish.png", 8463: "Styles/Resolve/FontOfLife/FontOfLife.png", 8429: "Styles/Resolve/Conditioning/Conditioning.png", 8444: "Styles/Resolve/SecondWind/SecondWind.png", 8473: "Styles/Resolve/BonePlating/BonePlating.png", 8451: "Styles/Resolve/Overgrowth/Overgrowth.png", 8453: "Styles/Resolve/Revitalize/Revitalize.png", 8242: "Styles/Sorcery/Unflinching/Unflinching.png",
  8351: "Styles/Inspiration/GlacialAugment/GlacialAugment.png", 8360: "Styles/Inspiration/UnsealedSpellbook/UnsealedSpellbook.png", 8369: "Styles/Inspiration/FirstStrike/FirstStrike.png", 8321: "Styles/Inspiration/CashBack/CashBack2.png", 8345: "Styles/Inspiration/BiscuitDelivery/BiscuitDelivery.png", 8347: "Styles/Inspiration/CosmicInsight/CosmicInsight.png", 8316: "Styles/Inspiration/JackOfAllTrades/JackofAllTrades2.png",
};

// Plus de champions qu'en fixtures : tableaux et podium remplis pour les captures.
const DEMO_CHAMPS: [number, string, string][] = [
  [103, "Ahri", "Ahri"], [61, "Orianna", "Orianna"], [266, "Aatrox", "Aatrox"], [157, "Yasuo", "Yasuo"],
  [222, "Jinx", "Jinx"], [412, "Thresh", "Thresh"], [64, "Lee Sin", "LeeSin"], [99, "Lux", "Lux"],
  [238, "Zed", "Zed"], [51, "Caitlyn", "Caitlyn"], [122, "Darius", "Darius"], [245, "Ekko", "Ekko"],
];
// `?mid=1` : une voie du milieu crédible, et de quoi noter les dix champions.
const MIDS: [number, string, string][] = [
  [105, "Fizz", "Fizz"], [134, "Syndra", "Syndra"], [1, "Annie", "Annie"], [34, "Anivia", "Anivia"], [103, "Ahri", "Ahri"], [112, "Viktor", "Viktor"], [238, "Zed", "Zed"], [61, "Orianna", "Orianna"], [7, "LeBlanc", "Leblanc"],
  [69, "Cassiopeia", "Cassiopeia"], [55, "Katarina", "Katarina"], [711, "Vex", "Vex"], [115, "Ziggs", "Ziggs"], [90, "Malzahar", "Malzahar"], [4, "Twisted Fate", "TwistedFate"], [127, "Lissandra", "Lissandra"], [45, "Veigar", "Veigar"], [3, "Galio", "Galio"],
];
const demoCatalog = () => {
  const c = JSON.parse(JSON.stringify(sampleCatalog()).replaceAll("26.24.1", "16.24.1")) as ReturnType<typeof sampleCatalog>;
  for (const [id, name, key] of DEMO_CHAMPS) {
    c.championNames[id] = name;
    c.championImages[id] = `https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/${key}.png`;
  }
  for (const [id, key] of Object.entries(demoCollection.keys)) {
    c.championImages[Number(id)] = `https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/${key}.png`;
    c.championNames[Number(id)] = demoCollection.champions.find((x) => x.id === Number(id))!.name;
  }
  for (const [id, name, key] of MIDS) {
    c.championNames[id] = name;
    c.championImages[id] = `https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/${key}.png`;
  }
  // Les cinq arbres, pour les captures : trois ne portent que leur icône.
  const others: [number, string][] = [[8000, "7201_Precision"], [8400, "7204_Resolve"], [8300, "7203_Whimsy"]];
  // Statistiques de base d'Ahri, pour la fiche champion.
  c.championStats = { 103: { hp: 590, hpPerLevel: 104, mp: 418, mpPerLevel: 25, armor: 21, armorPerLevel: 4.7, magicResist: 30, magicResistPerLevel: 1.3, attackDamage: 53, attackDamagePerLevel: 3, attackSpeed: 0.668, attackSpeedPerLevel: 2.2, moveSpeed: 330, range: 550, tags: ["Mage", "Assassin"], resource: "Mana" } };
  c.runeTrees = [...demoTrees, ...others.filter(([id]) => !demoTrees.some((tree) => tree.id === id)).map(([id]) => ({ id, slots: moreTrees[id] ?? [] }))];
  Object.values(moreTrees).flat(2).forEach((id) => {
    c.runeNames[id] ??= `Rune ${id}`;
  });
  for (const [id, file] of others) c.runeIcons[id] = `${PERKS}Styles/${file}.png`;
  for (const [id, path] of Object.entries({ ...moreIcons, ...demoRuneIcons })) c.runeIcons[Number(id)] = PERKS + path;
  for (const id of [1056, 2003, ...Object.keys(c.itemIcons).map(Number)]) c.itemIcons[id] = `${DD}/item/${id}.png`;
  // Sans nom ni icône, une case montrerait ses initiales : limite de la démo seulement.
  for (const id of [1054, 1055, 1056, 1058, 2003, 2031, 3006, 3009, 3020, 3047, 3089, 3102, 3111, 3135, 3157, 3158, 3165, 3340, 3364, 3916, 4645, 6655, 6672]) {
    c.itemIcons[id] = `${DD}/item/${id}.png`;
    c.itemNames[id] ??= `Objet ${id}`;
  }
  for (const [id, key] of [[3, "Exhaust"], [6, "Haste"], [12, "Teleport"], [21, "Barrier"]] as const) c.spellIcons[id] = `${DD}/spell/Summoner${key}.png`;
  c.itemNames[1056] = "Anneau de Doran";
  c.itemNames[2003] = "Potion de soin";
  return c;
};
const DD = "https://ddragon.leagueoflegends.com/cdn/16.24.1/img";
const demoTrees = [
  { id: 8100, slots: [[8112, 8128, 9923], [8126, 8139, 8143], [8137, 8140, 8141], [8135, 8105, 8106]] },
  { id: 8200, slots: [[8214, 8229, 8230], [8224, 8226, 8275], [8210, 8234, 8233], [8237, 8232, 8236]] },
];
const PERKS = "https://ddragon.leagueoflegends.com/cdn/img/perk-images/";
const D = "Styles/Domination/";
const R = "Styles/Sorcery/";
const demoRuneIcons: Record<number, string> = {
  8100: "Styles/7200_Domination.png", 8200: "Styles/7202_Sorcery.png",
  8112: D + "Electrocute/Electrocute.png", 8128: D + "DarkHarvest/DarkHarvest.png", 9923: D + "HailOfBlades/HailOfBlades.png",
  8126: D + "CheapShot/CheapShot.png", 8139: D + "TasteOfBlood/GreenTerror_TasteOfBlood.png", 8143: D + "SuddenImpact/SuddenImpact.png",
  8137: D + "SixthSense/SixthSense.png", 8140: D + "GrislyMementos/GrislyMementos.png", 8141: D + "DeepWard/DeepWard.png",
  8135: D + "TreasureHunter/TreasureHunter.png", 8105: D + "RelentlessHunter/RelentlessHunter.png", 8106: D + "UltimateHunter/UltimateHunter.png",
  8214: R + "SummonAery/SummonAery.png", 8229: R + "ArcaneComet/ArcaneComet.png", 8230: R + "PhaseRush/PhaseRush.png",
  8224: R + "NullifyingOrb/Axiom_Arcanist.png", 8226: R + "ManaflowBand/ManaflowBand.png", 8275: R + "NimbusCloak/6361.png",
  8210: R + "Transcendence/Transcendence.png", 8234: R + "Celerity/CelerityTemp.png", 8233: R + "AbsoluteFocus/AbsoluteFocus.png",
  8237: R + "Scorch/Scorch.png", 8232: R + "Waterwalking/Waterwalking.png", 8236: R + "GatheringStorm/GatheringStorm.png",
};
const rated = <T,>(values: T[], games: number[], rates: number[]) => values.map((value, i) => ({ value, games: games[i] ?? 3, winRate: rates[i % rates.length]! }));
/** Objets d'un rang : la moitié des parties au premier, puis de moins en moins. */
const ranked = (games: number, ids: number[]) => ({ games, items: rated(ids, ids.map((_, i) => Math.round(games / (i + 2))), [0.571, 0.548, 0.522, 0.536]) });
const demoDetails = () => {
  const RATES = [0.552, 0.541, 0.566, 0.487, 0.5, 0.627, 0.481, 0.584, 0.533];
  const GAMES = [720, 410, 290, 180, 90, 60, 34, 12, 6];
  /** Parties arrivées à chaque rang d'objet. */
  const REACHED = [1000, 1000, 960, 430, 210, 0];
  const items = [6655, 4645, 3089, 3157, 3135, 3165, 3916, 3102, 3020];
  const sets = (n: number) => rated(items.map((_, i) => Array.from({ length: n }, (__, k) => items[(i + k * (k + 1)) % items.length]!)), GAMES, RATES);
  const trees = Object.values({ ...Object.fromEntries(demoTrees.map((tree) => [tree.id, tree.slots])), ...moreTrees }) as number[][][];
  const all = trees.flatMap((slots) => slots.flat());
  const perks = rated(all, all.map((_, i) => (i % 7 === 2 ? 640 - i * 4 : 4 + (i % 9) * 7)), RATES);
  const shard = (ids: number[]) => rated(ids, [720, 210, 40], [0.541, 0.558, 0.533]);
  return sampleDetails({
    games: 1000,
    spells: rated([[4, 14], [4, 12], [4, 21], [6, 14], [4, 3], [4, 6]] as [number, number][], [640, 230, 70, 30, 8, 4], RATES),
    skillOrders: rated([["Q", "W", "E"], ["Q", "E", "W"]] as ("Q" | "W" | "E")[][] as never[], [930, 30], [0.55, 0.529]),
    boots: rated([3020, 3111, 3158, 3047, 3006, 3009], [409, 271, 265, 12, 8, 2], RATES),
    startItems: rated([[1056, 2003], [1056, 2031], [1055, 2003], [1054, 2003], [1056]], [426, 253, 80, 74, 68], RATES),
    itemPairs: sets(2),
    itemTriples: sets(3),
    itemQuads: sets(4),
    itemQuints: sets(5),
    itemSlots: REACHED.map((games, slot) => rated(items.map((_, i) => items[(i + slot * 2) % items.length]!), GAMES.map((g) => Math.round((g * games) / 2000)), RATES)),
    slotGames: REACHED,
    slotWinRates: [0.531, 0.535, 0.544, 0.548, 0.546, 0.54],
    // Les deux premiers cores ont leur suite, le troisième celle du champion.
    afterCore: [
      { core: [6655, 4645, 3089], ranks: [ranked(320, [3157, 3135, 3165, 3102]), ranked(140, [3135, 3165, 3157])] },
      { core: [6655, 3157, 3089], ranks: [ranked(180, [4645, 3135, 3165]), ranked(76, [3135, 3102, 3165])] },
    ],
    perks,
    primaryPerks: perks,
    secondaryPerks: rated(all.filter((_, i) => i % 3 !== 0), all.map((_, i) => (i % 11 === 4 ? 560 : 3 + (i % 8) * 9)), RATES),
    shards: [shard([5008, 5005, 5007]), shard([5008, 5010, 5001]), shard([5011, 5013, 5001])],
    figures: { cs15: 112.4, gold15: 5480, xp15: 6920, killParticipation: 0.51, damageShare: 0.24 },
    daily: Array.from({ length: 30 }, (_, i) => ({
      day: Date.UTC(2026, 10, 24 + i),
      patch: i < 17 ? "26.9" : "26.10",
      games: 120 + ((i * 37) % 80),
      winRate: 0.53 + Math.sin(i / 2) / 90 + Math.cos(i / 5) / 80,
      pickRate: 0.02 + 0.05 / (1 + Math.exp((16 - i) / 3)),
      banRate: 0.008 + 0.075 / (1 + Math.exp((20 - i) / 3)),
    })),
    byDuration: [15, 20, 25, 30, 35, 40].map((fromMin, i) => ({ fromMin, games: 80 + i * 20, winRate: [0.53, 0.574, 0.558, 0.534, 0.512, 0.53][i]! })),
  });
};
const demoMatchups = () => {
  const card = (opponentId: number, winRate: number, games: number) => ({ opponentId, winRate, games });
  const best = [card(238, 0.57, 212), card(157, 0.552, 390), card(245, 0.541, 161), card(99, 0.531, 244), card(122, 0.522, 77)];
  const worst = [card(61, 0.441, 301), card(51, 0.462, 65), card(266, 0.47, 88), card(222, 0.481, 54), card(64, 0.49, 58)];
  return { championId: 103, role: "mid" as const, patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND" as const, bracketMax: null, games: 1650, matchups: [...best, ...[...worst].reverse()], best, worst };
};
const ROLES = ["mid", "mid", "top", "mid", "adc", "support", "jungle", "support", "mid", "adc", "top", "jungle"] as const;
const demoTierlist = () => {
  const base = sampleTierlist();
  const ids = Object.keys(demoCatalog().championImages).map(Number);
  const grades = ["S", "S", "A", "A", "A", "B", "B", "B", "C", "C", "C", "D"] as const;
  return {
    ...base,
    // `?rows=N` : une liste longue (défilement), champions et voies en boucle.
    // `?many` : tout un rôle de champions différents, pour « Ton choix » rempli ; `?many=170` : une vraie tier list, toutes voies.
    entries: params.has("mid")
      ? [
          ...MIDS.map(([championId], n) => ({ ...base.entries[0]!, championId, role: "mid" as const, grade: grades[Math.floor(n / 2)]!, score: 1 - n / 30, games: championId === 238 ? 4000 : 2600 - n * 90, winRate: 0.534 - n * 0.0024 })),
          ...([[266, "top", 0.512], [64, "jungle", 0.507], [222, "adc", 0.523], [412, "support", 0.516], [122, "top", 0.503], [245, "jungle", 0.498], [51, "adc", 0.491], [99, "support", 0.509]] as const).map(([championId, role, winRate], n) => ({ ...base.entries[0]!, championId, role, winRate, grade: grades[n + 2]!, games: 1800, score: 0.6 - n / 40 })),
        ]
      : params.has("many")
      ? Array.from({ length: Math.max(40, Number(params.get("many")) || 0) }, (_, n) => n).map((n, _i, all) => ({ ...base.entries[0]!, championId: ids[n % ids.length]!, role: all.length > 40 ? ROLES[Math.floor(n / ids.length) % ROLES.length]! : ("mid" as const), grade: grades[Math.floor((n * 40) / all.length / 4) % grades.length]!, score: 1 - n / 200, games: 1500 - n * 8, winRate: 0.548 - n * 0.0004 }))
      : Array.from({ length: Math.min(60, Number(params.get("rows") ?? 12)) }, (_, n) => n).map((n) => {
      const i = n % DEMO_CHAMPS.length;
      const [championId] = DEMO_CHAMPS[i]!;
      return {
      ...base.entries[0]!,
      championId,
      role: ROLES[(i + Math.floor(n / DEMO_CHAMPS.length)) % ROLES.length]!,
      grade: grades[i]!,
      score: 1 - i * 0.07,
      games: 1900 - i * 130,
      winRate: 0.536 - i * 0.0045,
      pickRate: 0.14 - i * 0.009,
      banRate: 0.02 + ((i * 7) % 11) / 100,
      winRateDelta: ((i % 5) - 2) / 200,
    };
    }),
  };
};
const demoLadder = () => {
  const base = sampleLadder({ roleFilterAvailable: true });
  const fill = (e: (typeof base.entries)[number], i: number) => ({
    ...e,
    mainRole: ROLES[i % ROLES.length]!,
    topChampions: [0, 1, 2, 3].map((k) => DEMO_CHAMPS[(i + k * 3) % DEMO_CHAMPS.length]![0]),
    kda: 2.4 + (i % 5) * 0.35,
  });
  return { ...base, podium: base.podium.map(fill), entries: base.entries.map((e, i) => fill(e, i + 3)) };
};

// `?lite=1` : le mode léger.
let settings = sampleSettings(params.has("lite") ? { animations: false } : {});
let state = states[scenario] ?? states.selection!;
const listeners = new Set<(s: AppState) => void>();
const push = (over: Partial<AppState>) => {
  state = { ...state, ...over };
  listeners.forEach((cb) => cb(state));
};
/** Saison en cours d'import : 120 parties sur 480. */
function demoSeason(queue: number | null): SeasonStats {
  type Line = readonly [number, string, number, number];
  const mix: Line[] = [[103, "Ahri", 44, 25], [61, "Orianna", 29, 14], [157, "Yasuo", 22, 12], [222, "Jinx", 11, 5], [64, "LeeSin", 8, 3], [412, "Thresh", 4, 2], [111, "Nautilus", 2, 1]];
  const line = ([championId, championName, games, won]: Line) => ({
    championId, championName, games, wins: won, losses: games - won, kda: 2.8, avgKills: 6.2, avgDeaths: 4.7, avgAssists: 7.1, csPerMin: 7.4,
  });
  const wins = mix.reduce((n, c) => n + c[3], 0);
  return {
    puuid: "puuid-me",
    queue,
    import: { state: "importing", seasonStart: 0, total: 480, imported: 120, pending: 360, unavailable: 0, truncated: false, syncedAt: 1 },
    games: 120,
    wins,
    losses: 120 - wins,
    kills: 744,
    deaths: 564,
    assists: 852,
    kda: 2.8,
    champions: mix.map(line),
    roles: [
      { role: "mid", games: 95, wins: 51, share: 0.79, champions: mix.slice(0, 3).map(line) },
      { role: "adc", games: 11, wins: 5, share: 0.09, champions: mix.slice(3, 4).map(line) },
      { role: "jungle", games: 8, wins: 3, share: 0.07, champions: mix.slice(4, 5).map(line) },
      { role: "support", games: 6, wins: 3, share: 0.05, champions: mix.slice(5).map(line) },
    ],
  };
}

let demoLane: Role | null = null;
const demo: Bridge = {
  // `?collection=closed|none` : client fermé avec ou sans copie gardée.
  getCollection: () => {
    const mode = params.get("collection");
    const collection = {
      capturedAtMs: Date.now() - 86_400_000,
      puuid: "puuid-me",
      riotId: { gameName: "Lavande", tagLine: "EUW" },
      champions: demoCollection.champions,
      skins: demoCollection.skins,
      // `?wards=none` : liste non lue.
      wards:
        params.get("wards") === "none"
          ? null
          : ["Balise par défaut", "Balise hivernale", "Balise étoilée", "Balise des marais", "Balise de brume", "Balise solaire", "Balise d'obsidienne", "Balise aux lanternes de la très longue veillée d'hiver", "Balise corail", "Balise mécanique", "Balise des sables", "Balise astrale", "Balise feuillue", "Balise de cristal"].map(
              (name, id) => ({ id, name, owned: id % 3 !== 1, image: demoCatalog().itemIcons[[3340, 1056, 2003][id % 3]!] ?? null }),
            ),
    } as Collection;
    return wait(200, {
      collection: mode === "none" ? null : collection,
      issue: mode === "closed" || mode === "none" ? ("clientClosed" as const) : null,
    });
  },
  listFriends: async () =>
    (params.get("friends") === "none" ? [] : [["Mira", "puuid-live1"], ["Kestrel", "puuid-live2"], ["Sable", "puuid-live3"]]).map(([name, puuid]) => ({
      puuid: puuid!,
      riotId: { gameName: name!, tagLine: "EUW" },
      profileIconId: 10,
      addedAtMs: 0,
    })),
  addFriend: async () => [],
  removeFriend: async () => [],
  getFriendGame: (puuid) => {
    const game = sampleLiveGame();
    if (params.get("live") !== "1") return Promise.reject("not_found");
    const champion = { "puuid-live1": 157, "puuid-live2": 103, "puuid-live3": 222 }[puuid] ?? 103;
    return Promise.resolve({
      ...game,
      startedAtMs: Date.now() - 850_000,
      participants: [{ ...game.participants[0]!, puuid, championId: champion }],
    });
  },
  onRecap: () => () => {},
  getRecap: async () => (scenario === "recap"
      // La partie finie est la première de l'historique fictif : le détail complet s'affiche.
      ? sampleRecap({ gameId: Number(sampleHistory(0, "puuid-me").matches[0]!.matchId.split("_")[1]), lp: { before: { tier: "EMERALD", division: "II", lp: 46 }, after: { tier: "EMERALD", division: "II", lp: 64 }, delta: 18 } })
      : null),
  onState(cb) {
    listeners.add(cb);
    cb(state);
    return () => listeners.delete(cb);
  },
  getState: async () => state,
  importNow: () =>
    new Promise((r) =>
      setTimeout(() => {
        const ok = Math.random() > 0.3;
        push({ lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "ok", items: ok ? "ok" : "error" } } });
        r();
      }, 900),
    ),
  setOpponent: async (opponent) => {
    push({ opponent });
    setTimeout(() => push({ stats: demoDuel(opponent) }), 300);
  },
  setRole: async (role) => {
    // Comme le cœur : stats rechargées au changement de rôle.
    const stats = state.stats;
    push({ role, stats: null, loading: true });
    setTimeout(() => push({ stats: stats ?? sampleStats(), loading: false }), 700);
  },
  onUpdate: () => () => {},
  onAutoImport: () => () => {},
  // `?server=unreachable|unauthorized|timeout|error` : état du bandeau.
  checkServer: async () => {
    const down = params.get("server");
    if (down) throw down;
  },
  sendReport: async () => {},
  hasLastCrash: async () => false,
  reportUiError: async () => {},
  // `?news=1.9.0` : première ouverture après une mise à jour depuis cette version.
  getVersion: async () => (params.has("news") ? (localStorage.setItem("hpl.whatsnew", params.get("news")!), "2.0.3") : "0.1.0"),
  isWindowVisible: async () => true,
  onWindowVisible: () => () => {},
  checkUpdate: async () => null,
  exportLogs: async () => "C:\\Users\\Lavande\\Downloads\\hpl-journaux-1.log",
  resetLocalData: async () => {},
  importInvite: async () => ({ status: "imported" as const, serverUrl: settings.serverUrl }),
  installUpdate: async () => {},
  getUpdateStatus: async () => (params.has("update") ? { version: "0.60.0", notes: "- Fiche champion avec les statistiques de base\n- Vue de tous les comptes liés\n- Correctif : la sélection garde le rôle choisi" } : null),
  getSettings: async () => ({ ...settings, overlayEnabled: settings.overlayEnabled || params.has("fs"), ...(params.has("first") ? { onboardingDone: false } : {}) }),
  setSettings: async (s) => {
    settings = s;
  },
  getMyRiotId: async () =>
    profileMode === "noid" ? null : { riotId: { gameName: "Lavande", tagLine: "EUW" }, source: "client" as const },
  // Version Data Dragon réellement publiée, pour que les portraits s'affichent.
  getCatalog: async () => demoCatalog(),
  refreshProfile: (gameName, tagLine) => demo.getProfile(gameName, tagLine),
  getPlayerMastery: () => wait(400, []),
  getProfile: (gameName, tagLine) => {
    if (profileMode === "loading") return new Promise(() => {});
    if (profileMode === "error") return wait(400, null).then(() => Promise.reject("not_found"));
    // « Kestrel » est le coéquipier qui revient dans l'historique d'exemple (comparateur).
    const friend = { gameName, tagLine, puuid: gameName === "Kestrel" ? "puuid-duo-1" : `puuid-${gameName}`, solo: null };
    return wait(500, sampleProfile(gameName === "Lavande" ? {} : friend));
  },
  getHistory: (puuid, start, _queue) => {
    if (params.get("history") === "slow") return new Promise<never>(() => {});
    // Notes et multikills d'exemple : le tableau de bord les affiche.
    const page = sampleHistory(start, puuid);
    if (start === 0) {
      page.matches[1]!.participants.find((p) => p.puuid === puuid)!.tripleKills = 1;
      page.matches[3]!.participants.find((p) => p.puuid === puuid)!.pentaKills = 1;
      page.matches[5]!.participants.find((p) => p.puuid === puuid)!.firstBlood = true;
    }
    // Deux coéquipiers qui reviennent : le bloc « Joué avec » a de quoi montrer.
    page.matches.forEach((m, i) => {
      if (i % 2 === 0) Object.assign(m.participants[0]!, { puuid: "puuid-duo-1", gameName: "Kestrel" });
      if (i % 3 === 0) Object.assign(m.participants[1]!, { puuid: "puuid-duo-2", gameName: "Mira" });
    });
    const points = [82, 100, 69, 39, 73, 52];
    page.scores = page.matches.map((m, i) => {
      const pts = points[i % points.length]!;
      const axes = { combat: 62, survival: 55, vision: 80 + (i % 5) * 4, objectives: 48, farm: 58 };
      return {
        matchId: m.matchId,
        players: m.participants.map((p, k) => {
          const mine = p.puuid === puuid;
          const n = mine ? pts : 34 + ((k * 13 + i * 7) % 55);
          const badge = mine && pts > 90 ? ("mvp" as const) : k === 7 ? ("ace" as const) : null;
          return { puuid: p.puuid, score: n / 10, points: n, rank: mine && pts > 90 ? 1 : k + 1, axes, bestOfTeam: mine && pts > 90, badge };
        }),
      };
    });
    return wait(start ? 800 : 400, page);
  },
  getLp: (puuid) =>
    wait(300, {
      puuid,
      points: puuid === "puuid-me" ? sampleLp(puuid).points : [],
      // LP attribués par le serveur à quelques parties : montrés avec « ≈ ».
      games: sampleHistory(0, puuid).matches.filter((m) => m.queueId === 420 && !m.remake).map((m) => ({ matchId: m.matchId, delta: m.participants.find((p) => p.puuid === puuid)?.win ? 21 : -17 })),
    }),
  getMatchTimeline: () => {
    // Partie inventée : trajets par voie, éliminations, objectifs et achats datés.
    const players = sampleHistory(0, "puuid-me").matches[0]!.participants;
    const me = Math.max(0, players.findIndex((p) => p.puuid === "puuid-me"));
    const foe = (me + 5) % 10;
    const jungle = me < 5 ? 6 : 1;
    const ally = me < 5 ? 1 : 6;
    const lane: [number, number][] = [[2200, 11_500], [6500, 8200], [7600, 7400], [11_800, 3200], [12_400, 2400]];
    const positions = Array.from({ length: 10 }, (_, i) =>
      Array.from({ length: 29 }, (_, m): [number, number] => {
        if (m === 0) return i < 5 ? [600 + i * 120, 700] : [14_200 - (i % 5) * 120, 14_100];
        // Minute 20 : tout le monde au même endroit, le cas le plus serré.
        if (m === 20) return [8200, 8300];
        const [x, y] = lane[i % 5]!;
        const push = (i < 5 ? 1 : -1) * 350;
        return [Math.round(x + push + Math.sin(m / 2 + i) * 900), Math.round(y + push + Math.cos(m / 3 + i) * 900)];
      }),
    );
    const events = {
      kills: [
        { atMs: 370_000, killer: jungle, victim: me, assists: [foe], x: 5200, y: 10_100 },
        { atMs: 700_000, killer: me, victim: foe, assists: [], x: 7200, y: 7600 },
        { atMs: 790_000, killer: foe, victim: me, assists: [], x: 7000, y: 7900 },
        { atMs: 1_260_000, killer: me, victim: foe, assists: [ally], x: 8200, y: 8300 },
        { atMs: 1_265_000, killer: ally, victim: jungle, assists: [me], x: 8300, y: 8200 },
        { atMs: 1_272_000, killer: me, victim: (foe + 1) % 10, assists: [], x: 8400, y: 8100 },
        { atMs: 1_500_000, killer: null, victim: me, assists: [], x: 400, y: 14_600 },
      ],
      objectives: [
        { atMs: 540_000, kind: "grubs" as const, teamId: 100, players: [jungle], x: 5000, y: 10_400 },
        { atMs: 1_025_000, kind: "dragon" as const, teamId: me < 5 ? 200 : 100, players: [jungle], x: 9800, y: 4400 },
        { atMs: 1_330_000, kind: "dragon" as const, teamId: me < 5 ? 100 : 200, players: [ally], x: 9800, y: 4400 },
        { atMs: 1_480_000, kind: "baron" as const, teamId: me < 5 ? 100 : 200, players: [me], x: 5000, y: 10_400 },
      ],
      wards: Array.from({ length: 10 }, () => [100_000]),
      positions,
    };
    const items = Array.from({ length: 10 }, (_, i) =>
      [3020, 6655, 3089, 3157, 4645].map((itemId, n) => ({ atMs: 15_000 + n * 190_000 + i * 1000, itemId, sold: false })),
    );
    const curve = (base: number, swing: number) => Array.from({ length: 29 }, (_, m) => Math.round(m * base + Math.sin(m / 5 + swing) * m * 22));
    return wait(400, { ...sampleTimeline(), items, gold: Array.from({ length: 10 }, (_, i) => curve(390, i < 5 ? 0 : 1.6)), xp: Array.from({ length: 10 }, (_, i) => curve(470, i < 5 ? 1 : 2.4)), cs: Array.from({ length: 10 }, (_, i) => Array.from({ length: 29 }, (_, m) => Math.round(m * (6.4 + (i % 4) * 0.5)))), damage: Array.from({ length: 10 }, (_, i) => Array.from({ length: 29 }, (_, m) => Math.round(m * (520 + (i % 3) * 110)))), events });
  },
  getMetPlayers: (_puuid, others) =>
    wait(300, { players: others.slice(0, 2).map((puuid, i) => ({ puuid, games: 4 - i * 2, wins: 2, together: 3 - i * 2, togetherWins: 1, lastAt: Date.now() })), truncated: false }),
  getMatchRanks: () => wait(400, sampleMatchRanks()),
  getEarlyDeaths: (_puuid, matches) => wait(400, { games: matches.map((matchId, i) => ({ matchId, deaths: i % 5 === 2 ? 0 : 1 + (i % 3) })), pending: false }),
  getHome: () => wait(300, sampleHome()),
  getDamageMix: () => wait(200, sampleDamageMix()),
  getRotation: () => wait(300, sampleRotation()),
  getPatchChanges: () => wait(300, samplePatchChanges()),
  // `?season=none` : serveur sans import de saison.
  requestSeasonImport: () => (params.get("season") === "none" ? Promise.reject("not_found") : wait(100, demoSeason(null).import)),
  minimizeWindow: () => Promise.resolve(),
  toggleMaximizeWindow: () => Promise.resolve(),
  closeWindow: () => Promise.resolve(),
  cancelSeasonImport: () => wait(100, demoSeason(null).import),
  getSeasonStats: (_puuid, queue) => wait(200, demoSeason(queue)),
  // `?live=pick` : partie pas encore vue par le serveur, champion importé seulement.
  getLiveGame: () => {
    if (params.get("live") === "pick") return Promise.reject("not_found");
    const game = sampleLiveGame();
    // Moi : Ahri au mid, en face Zed.
    const champions = [266, 64, 103, 222, 412, 122, 61, 238, 51, 99];
    const lanes = ["top", "jungle", "mid", "adc", "support"] as const;
    // `?live=guess` : aucune voie lue en jeu, la mienne se corrige d'un clic.
    const roleSure = params.get("live") === "guess" ? undefined : true;
    game.participants.forEach((p, i) => Object.assign(p, { championId: champions[i], role: lanes[i % 5], roleSure, keystoneId: p.bot ? null : 8112, subStyle: p.bot ? null : 8000 }));
    const [mine, other] = [game.participants[2]!, game.participants.slice(0, 5).find((p) => p.role === demoLane)];
    if (demoLane && other) [other.role, mine.role] = [mine.role, demoLane];
    return wait(200, game);
  },
  setLiveRole: async (_game, _team, _champion, role) => {
    demoLane = role;
  },
  getCurrentPick: async () => (params.get("live") === "pick" ? { championId: 103, role: "mid" as const } : null),
  getLiveBoard: async () =>
    [266, 64, 103, 222, 412, 122, 61, 238, 51, 99].map((championId, i) => ({
      teamId: i < 5 ? 100 : 200,
      championId,
      level: 11 - (i % 3),
      kills: (i * 3) % 7,
      deaths: (i * 5) % 6,
      assists: (i * 2) % 9,
      cs: i % 5 === 4 ? 24 : 96 + i * 7,
      items: [3089, 3020, i % 2 ? 3157 : 3165, i % 3 ? 0 : 1058, 0, 0, 3340],
    })),
  getLivePlayers: () => {
    // Des rangs et des maîtrises différents d'un joueur à l'autre.
    const tiers = [["DIAMOND", "IV", 21, 112, 80, 412], ["EMERALD", "I", 76, 64, 61, 38], ["EMERALD", "II", 42, 58, 40, 236], ["", "", 0, 0, 0, 0], ["PLATINUM", "I", 90, 33, 47, 91], ["DIAMOND", "III", 8, 140, 126, 77], ["EMERALD", "I", 55, 71, 66, 154], ["DIAMOND", "IV", 0, 49, 27, 310], ["", "", 0, 0, 0, 0], ["", "", 0, 0, 0, 0]] as const;
    const read = sampleLiveDetails();
    read.players.forEach((p, i) => {
      const [tier, division, lp, wins, losses, k] = tiers[i]!;
      p.solo = tier ? { queue: "solo", tier, division, lp, wins, losses } : null;
      p.mastery = { level: 7, points: i === 6 ? 0 : k * 1000 };
    });
    return wait(300, read);
  },
  getLeaderboard: () => wait(300, demoLadder()),
  getChampionStats: (_id, _role, _tier, _max, vs) => {
    const stats = vs ? demoDuel(vs) : demoStats();
    // `?one` : un champion au premier objet obligé, un seul build.
    return wait(200, params.has("one") ? { ...stats, builds: stats.builds.slice(0, 1) } : stats);
  },
  getChampionDetails: (id) => {
    const details = demoDetails();
    // `?mid=1` : chaque champion a sa courbe selon la durée, pour comparer les équipes.
    if (params.has("mid")) details.byDuration = details.byDuration.map((p, i) => ({ ...p, games: 400, winRate: 0.512 + (((id * 7) % 11) - 5) / 300 + ((i - 2) * (((id * 3) % 7) - 3)) / 250 }));
    return wait(200, details);
  },
  chooseBuild: async (runes, core, page = 0) => push({ buildChoice: { runes, core, page } }),
  getChampionMastery: () => wait(200, sampleMastery()),
  getRecordingStatus: () => wait(100, { state: "waiting" as const, usedBytes: 532_500_000, maxBytes: 20_000_000_000 }),
  onRecording: () => () => {},
  listRecordings: () => wait(200, sampleRecordings()),
  openRecordingsFolder: () => wait(0, undefined),
  openLegal: () => wait(0, undefined),
  hasLegalPages: () => wait(0, true),
  getOverlayEditing: () => wait(0, false),
  setOverlayEditing: (editing) => wait(100, editing),
  onOverlayEditing: () => () => {},
  dragOverlay: () => wait(0, undefined),
  getGameFullscreen: () => Promise.resolve(params.has("fs")),
  resetOverlayPosition: () => wait(100, undefined),
  getChampionSynergies: () => wait(200, sampleSynergies()),
  getChampionSouls: () => wait(200, { ...sampleSouls(), souls: ["AIR", "HEXTECH", "EARTH", "FIRE", "CHEMTECH", "WATER"].map((element, i) => ({ element, taken: { games: 46 - i * 3, wins: 39 - i * 3 }, conceded: null })) }),
  getStudio: (metric, by) => wait(200, sampleStudio({ metric, by })),
  getStudioOverview: () => wait(200, sampleStudioOverview()),
  getChampionPlayers: (championId) => {
    const one = sampleChampionPlayers().players[0]!;
    const players = ["Lavande", "Pivoine", "Glycine sauvage", "Iris", "Mimosa"].map((gameName, i) => ({ ...one, rank: i + 1, gameName, games: 405 - i * 31, wins: 235 - i * 21, playerGames: 500 }));
    return wait(200, sampleChampionPlayers({ championId, players, total: 5 }));
  },
  getOtps: () => wait(200, sampleChampionPlayers({ championId: null })),
  getPros: () => wait(200, sampleProList()),
  // `?pro=empty|old` : collecte en cours ou serveur trop ancien.
  getProBuilds: (championId) => {
    const [a, b] = sampleProBuilds().games as [ProBuild, ProBuild];
    const full = [3089, 3020, 3157, 6655, 4645, 3135];
    const games = [{ ...a, items: full }, b, { ...a, player: "Exemple Au Nom Très Long", win: false, kills: 12, deaths: 11, assists: 24, items: full.slice(0, 5) }];
    return params.get("pro") === "old" ? Promise.reject("not_found") : wait(250, sampleProBuilds({ championId, games: params.get("pro") === "empty" ? [] : games }));
  },
  getDuo: () => wait(200, sampleDuo()),
  getDuoPairs: () => wait(200, sampleDuo()),
  // La vraie liste, lue comme le fait l'application.
  getChampionSkins: async (id) => {
    const key = (demoCollection.keys as Record<string, string>)[id];
    const doc = await (await fetch(`https://ddragon.leagueoflegends.com/cdn/16.24.1/data/fr_FR/champion/${key}.json`)).json();
    return (doc.data[key!].skins as { num: number; name: string; parentSkin?: number }[]).filter((s) => s.num && !s.parentSkin).map((s) => ({ number: s.num, name: s.name }));
  },
  getChampionKit: () => wait(100, sampleKit().map((a) => ({ ...a, image: a.key === "P" ? `${DD}/champion/Ahri.png` : `${DD}/spell/Ahri${a.key}.png` }))),
  getChampionPatches: () => Promise.reject("not_found"),
  // `?duels=slow|none|fail` : chargement, aucune donnée, serveur en erreur.
  getChampionMatchups: (championId, _role, _tier, _max, widen) => {
    const mode = params.get("duels");
    if (mode === "slow") return new Promise<never>(() => {});
    if (mode === "none") return Promise.reject("not_found");
    if (mode === "fail") return Promise.reject("unreachable");
    const all = demoMatchups();
    // L'adversaire de la partie fictive a son duel.
    if (!all.matchups.some((m) => m.opponentId === 238)) all.matchups.push({ opponentId: 238, games: 390, winRate: 0.528 });
    const other = (m: { opponentId: number }) => m.opponentId !== championId;
    const kept = { ...all, championId, matchups: all.matchups.filter(other), best: all.best.filter(other), worst: all.worst.filter(other) };
    if (!widen) return wait(200, kept);
    // Élargi : chaque duel dit à quelle étape il a assez de parties.
    const steps = ["tier", "allRanks", "twoPatches"] as const;
    const stepOf = new Map(kept.matchups.map((m, i) => [m.opponentId, steps[i % steps.length]]));
    const label = (list: typeof kept.matchups) => list.map((m) => ({ ...m, step: stepOf.get(m.opponentId) }));
    return wait(200, { ...kept, matchups: label(kept.matchups), best: label(kept.best), worst: label(kept.worst) });
  },
  // `?counters=none|one|fail|slow` pour les états du bloc des contres.
  getCounters: (opponentId, role) => {
    const mode = params.get("counters");
    if (mode === "slow") return new Promise<never>(() => {});
    if (mode === "fail") return Promise.reject("unreachable");
    const duel = (championId: number, games: number, wins: number, step: "tier" | "allRanks" | "twoPatches") => ({ championId, games, wins, winRate: wins / games, step });
    if (params.has("mid"))
      return wait(200, { opponentId, role: role as "mid", picks: [duel(90, 210, 116, "tier"), duel(61, 162, 88, "tier"), duel(127, 140, 75, "tier"), duel(3, 98, 52, "allRanks")].map((d) => ({ duel: d, mine: d.championId === 61 })), locked: null, ownedChecked: true });
    const picks = [
      { duel: duel(61, 62, 34, "tier"), mine: true },
      { duel: duel(157, 75, 42, "allRanks"), mine: false },
      { duel: duel(134, 58, 31, "twoPatches"), mine: false },
    ];
    return wait(200, { opponentId, role: role as "mid", picks: mode === "none" ? [] : mode === "one" ? picks.slice(0, 1) : picks, locked: duel(103, 812, 425, "tier"), ownedChecked: true });
  },
  getChampionAverages: () =>
    wait(200, { championId: 103, role: "mid" as const, patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND" as const, bracketMax: null, games: 1650, lowData: false, durationS: 1830, kills: 6.4, deaths: 4.9, assists: 7.2, csPerMin: 7.1, goldPerMin: 412, damagePerMin: 760, damageTakenPerMin: 610, visionPerMin: 0.82 }),
  getTierlist: (_role, _tier, _max, _patch, _offMeta, days) =>
    params.get("tierlist") === "slow" ? new Promise<never>(() => {}) : params.get("tierlist") === "fail" ? Promise.reject("unreachable") : wait(300, days ? { ...demoTierlist(), patch: "", previousPatch: null, days, sinceMs: Date.now() - Math.min(days, 12) * 86_400_000 } : demoTierlist()),
  getPlayerNote: (puuid) =>
    wait(100, puuid === "puuid-live0" ? { text: "Très bon en début de partie.", updatedAtMs: Date.now() } : null),
  setPlayerNote: (_puuid, text) => wait(100, text ? { text, updatedAtMs: Date.now() } : null),
  listAccounts: () => wait(100, { accounts: [{ riotId: { gameName: "Lavande", tagLine: "EUW" }, puuid: "puuid-me", region: "euw1", profileIconId: 0, summonerLevel: 312, lastUsedMs: 0, origin: "client" as const }, { riotId: { gameName: "Pivoine", tagLine: "EUW" }, puuid: "puuid-pivoine", region: "euw1", profileIconId: 0, summonerLevel: 64, lastUsedMs: 0, origin: "manual" as const }], active: { gameName: "Lavande", tagLine: "EUW" } }),
  addAccount: () => Promise.reject("not_found"),
  removeAccount: () => wait(100, { accounts: [{ riotId: { gameName: "Lavande", tagLine: "EUW" }, puuid: "puuid-me", region: "euw1", profileIconId: 0, summonerLevel: 312, lastUsedMs: 0, origin: "client" as const }], active: { gameName: "Lavande", tagLine: "EUW" } }),
  setActiveAccount: () => wait(100, { accounts: [{ riotId: { gameName: "Lavande", tagLine: "EUW" }, puuid: "puuid-me", region: "euw1", profileIconId: 0, summonerLevel: 312, lastUsedMs: 0, origin: "client" as const }], active: { gameName: "Lavande", tagLine: "EUW" } }),
};

const CHAMPS = [
  ["Ahri", 103],
  ["Jinx", 222],
  ["Thresh", 412],
] as const;
let champ = 0;
addEventListener("keydown", (e) => {
  if (e.key !== "c" || !state.selection) return;
  champ = (champ + 1) % CHAMPS.length;
  const [key, id] = CHAMPS[champ]!;
  const labels = sampleLabels();
  push({
    selection: { ...state.selection, championId: id },
    labels: {
      ...labels,
      championName: key,
      championImage: labels.championImage.replace("Ahri", key),
      championSplash: labels.championSplash.replace("Ahri", key),
    },
  });
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {params.has("overlayEdit") ? (
      <OverlayEdit bridge={demo} />
    ) : (
      <BridgeContext.Provider value={demo}>
        <App initialTab={tab} />
      </BridgeContext.Provider>
    )}
  </StrictMode>,
);

// `?status=owned` : la vue « Possédés » de la Collection.
if (params.get("status") === "owned") {
  const t = setInterval(() => {
    const owned = document.querySelector<HTMLButtonElement>(".col-status button:nth-child(2)");
    if (owned) {
      clearInterval(t);
      owned.click();
    }
  }, 100);
}

// Capture de l'onglet Champions de la Collection : `?tab=collection&view=champions`.
if (params.get("view") === "champions") {
  const t = setInterval(() => {
    const champions = document.querySelector<HTMLButtonElement>(".collection .head-tabs button:last-child");
    if (champions) {
      clearInterval(t);
      champions.click();
    }
  }, 100);
}

// Capture du détail : ouvre la première partie dès que la liste est là.
if (params.get("open")) {
  const t = setInterval(() => {
    const first = document.querySelector<HTMLButtonElement>(".match-sum");
    if (first) {
      clearInterval(t);
      first.click();
    }
  }, 100);
}
