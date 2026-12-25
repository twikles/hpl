import type { RankAverages } from "./generated/RankAverages";
import type { Recording } from "./generated/Recording";
import type { LoadingScreen } from "./generated/LoadingScreen";
import type { ChampionMastery } from "./generated/ChampionMastery";
import type { MatchRanks } from "./generated/MatchRanks";
import type { MatchTimeline } from "./generated/MatchTimeline";
import type { Draft } from "./generated/Draft";
import type { Ability } from "./generated/Ability";
import type { ChampionDetails } from "./generated/ChampionDetails";
import type { ChampionSouls } from "./generated/ChampionSouls";
import type { ModeChampionStats } from "./generated/ModeChampionStats";
import type { ModeTierList } from "./generated/ModeTierList";
import type { ChampionSynergies } from "./generated/ChampionSynergies";
import type { DuoResponse } from "./generated/DuoResponse";
import type { Recap } from "./generated/Recap";
// Données d'exemple réalistes, partagées par les tests et la page de démo (`demo.html`).
// Non importé par `main.tsx` : absent du build de production.
import type { AppState } from "./generated/AppState";
import type { Catalog } from "./generated/Catalog";
import type { ChampionStats } from "./generated/ChampionStats";
import type { Collection } from "./generated/Collection";
import type { SkinRarity } from "./generated/SkinRarity";
import type { HistoryPage } from "./generated/HistoryPage";
import type { Labels } from "./generated/Labels";
import type { LpHistory } from "./generated/LpHistory";
import type { HomeResponse } from "./generated/HomeResponse";
import type { MatchScores } from "./generated/MatchScores";
import type { LiveDetails } from "./generated/LiveDetails";
import type { LiveTags } from "./generated/LiveTags";
import type { LiveGame } from "./generated/LiveGame";
import type { ChampionRotation } from "./generated/ChampionRotation";
import type { PatchChanges } from "./generated/PatchChanges";
import type { LadderEntry } from "./generated/LadderEntry";
import type { LadderResponse } from "./generated/LadderResponse";
import type { TierListResponse } from "./generated/TierListResponse";
import type { TierEntry } from "./generated/TierEntry";
import type { MatchParticipant } from "./generated/MatchParticipant";
import type { MatchSummary } from "./generated/MatchSummary";
import type { PlayerProfile } from "./generated/PlayerProfile";
import type { Role } from "./generated/Role";
import type { Settings } from "./generated/Settings";
import type { StudioOverview } from "./generated/StudioOverview";
import type { StudioResponse } from "./generated/StudioResponse";
import type { ChampionPlayers } from "./generated/ChampionPlayers";
import type { ProBuilds } from "./generated/ProBuilds";
import type { BanSuggestions } from "./generated/BanSuggestions";
import type { ProList } from "./generated/ProList";

const DDRAGON = "https://ddragon.leagueoflegends.com";
const VERSION = "26.24.1";

export const sampleStats = (): ChampionStats => ({
  championId: 103,
  role: "mid",
  patch: "26.24",
  fromPreviousPatch: false,
  lowData: false,
  games: 18402,
  winRate: 0.524,
  pickRate: 0.091,
  banRate: 0.068,
  runes: {
    value: {
      primaryStyleId: 8100,
      subStyleId: 8200,
      perkIds: [8112, 8139, 8138, 8106, 8210, 8237],
      shardIds: [5005, 5008, 5001],
    },
    games: 7545,
    winRate: 0.531,
  },
  spells: { value: [4, 14], games: 15020, winRate: 0.526 },
  startItems: { value: [1056, 2003, 2003], games: 14110, winRate: 0.525 },
  coreItems: { value: [6655, 4645, 3089], games: 4210, winRate: 0.561 },
  coreTimingsMin: [11, 19, 26],
  boots: { value: 3020, games: 12230, winRate: 0.527 },
  skillPath: {
    value: ["Q", "W", "E", "Q", "Q", "R", "Q", "E", "Q", "E", "R"],
    games: 6011,
    winRate: 0.529,
  },
  skillMaxOrder: ["Q", "E", "W"],
  bracket: "DIAMOND",
  bracketMax: null,
  runeVariants: [],
  coreVariants: [],
  builds: [],
  roleShare: [{ role: "mid", games: 18402, share: 1 }],
});

export const sampleLabels = (): Labels => ({
  championName: "Ahri",
  championImage: `${DDRAGON}/cdn/${VERSION}/img/champion/Ahri.png`,
  championSplash: `${DDRAGON}/cdn/img/champion/splash/Ahri_0.jpg`,
  runeNames: {
    8100: "Domination",
    8200: "Sorcellerie",
    8112: "Électrocution",
    8139: "Goût du sang",
    8138: "Collection de globes oculaires",
    8106: "Chasseur ultime",
    8210: "Transcendance",
    8237: "Brûlure",
    5005: "Vitesse d'attaque",
    5008: "Force adaptative",
    5001: "PV croissants",
  },
  itemNames: {
    1056: "Anneau de Doran",
    2003: "Potion de soin",
    6655: "Compagnon de Luden",
    4645: "Fléau d'ombre",
    3089: "Coiffe de Rabadon",
    3020: "Chaussures du sorcier",
  },
  spellNames: { 4: "Saut éclair", 14: "Embrasement" },
  runeIcons: Object.fromEntries(
    Object.entries({
      8100: "Styles/7200_Domination.png",
      8200: "Styles/7202_Sorcery.png",
      8112: "Styles/Domination/Electrocute/Electrocute.png",
      8139: "Styles/Domination/TasteOfBlood/GreenTerror_TasteOfBlood.png",
      8138: "Styles/Domination/EyeballCollection/EyeballCollection.png",
      8106: "Styles/Domination/UltimateHunter/UltimateHunter.png",
      8210: "Styles/Sorcery/Transcendence/Transcendence.png",
      8237: "Styles/Sorcery/Scorch/Scorch.png",
      ...Object.fromEntries(
        [[5001, "HealthScaling"], [5005, "AttackSpeed"], [5007, "CDRScaling"], [5008, "AdaptiveForce"], [5010, "MovementSpeed"], [5011, "HealthPlus"], [5013, "Tenacity"]].map(
          ([id, name]) => [id, `StatMods/StatMods${name}Icon.png`],
        ),
      ),
    }).map(([id, path]) => [id, `${DDRAGON}/cdn/img/perk-images/${path}`]),
  ),
  itemIcons: Object.fromEntries(
    [1056, 2003, 6655, 4645, 3089, 3020].map((id) => [id, `${DDRAGON}/cdn/${VERSION}/img/item/${id}.png`]),
  ),
  spellIcons: {
    4: `${DDRAGON}/cdn/${VERSION}/img/spell/SummonerFlash.png`,
    14: `${DDRAGON}/cdn/${VERSION}/img/spell/SummonerDot.png`,
  },
});

export const sampleState = (over: Partial<AppState> = {}): AppState => ({
  lcu: "champ_select",
  phase: "champSelect",
  queueId: 420,
  selection: { gameId: 7001, championId: 103, role: "mid", locked: true },
  role: "mid",
  stats: sampleStats(),
  statsError: null,
  loading: false,
  lastImport: null,
  labels: sampleLabels(),
  patch: "26.24",
  bracket: "DIAMOND",
  bracketMax: null,
  statsCached: false,
  draft: null,
  buildChoice: { runes: 0, core: 0 },
  ...over,
});

const pick = (championId: number, role: Draft["allies"][number]["role"], over: Partial<Draft["allies"][number]> = {}) => ({
  championId,
  role,
  me: false,
  hovering: false,
  ...over,
});

/** Sélection complète : Ahri (moi), sans aucune identité de joueur. */
export const sampleDraft = (over: Partial<Draft> = {}): Draft => ({
  allies: [pick(266, "top"), pick(64, "jungle"), pick(103, "mid", { me: true }), pick(222, "adc"), pick(412, "support")],
  enemies: [pick(122, null), pick(245, null), pick(238, null), pick(51, null), pick(99, null)],
  phase: "FINALIZATION",
  endsAtMs: null,
  allyBans: [157, 555, 84, 11, 350],
  enemyBans: [875, 141, 517, 24, 53],
  bans: [157, 555, 84, 11, 350, 875, 141, 517, 24, 53],
  ...over,
});

export const sampleMastery = (): ChampionMastery[] => [
  { championId: 103, level: 21, points: 243_800 },
  { championId: 99, level: 9, points: 71_250 },
  { championId: 61, level: 5, points: 24_100 },
  { championId: 134, level: 2, points: 4_380 },
];

/** Écran de chargement : un joueur masqué et des bilans incomplets compris. */
export const sampleLoadingScreen = (over: Partial<LoadingScreen> = {}): LoadingScreen => ({
  gameId: 4242,
  queueId: 420,
  custom: false,
  partial: true,
  players: [266, 64, 103, 222, 412, 122, 245, 238, 51, 99].map((championId, i) =>
    i === 7
      ? { puuid: "", riotId: null, championId, teamId: 200, hidden: true, rankKnown: false, solo: null, days3: null, days30: null }
      : {
          puuid: `loading-${i}`,
          riotId: { gameName: `Joueur ${i + 1}`, tagLine: "EUW" },
          championId,
          teamId: i < 5 ? 100 : 200,
          hidden: false,
          rankKnown: true,
          solo: i === 4 ? null : { queue: "solo" as const, tier: "GOLD", division: "II", lp: 12 + i * 7, wins: 40 + i, losses: 38 },
          days3: { games: 4, wins: 1 + (i % 4), analyzed: 4, complete: true },
          days30: i % 3 === 0 ? { games: 57, wins: 9, analyzed: 16, complete: false } : { games: 12, wins: 7, analyzed: 12, complete: true },
        },
  ),
  ...over,
});

export const sampleRecordings = (): Recording[] => [
  { name: "HPL_2026-12-23_21-14-02_002.mp4", bytes: 231_000_000, modifiedMs: 1_798_060_000_000 },
  { name: "HPL_2026-12-23_21-14-02_001.mp4", bytes: 301_500_000, modifiedMs: 1_798_059_700_000 },
];

export const sampleSettings = (over: Partial<Settings> = {}): Settings => ({
  serverUrl: "http://localhost:8787",
  accessKey: "",
  autoImport: true,
  flashKey: "F",
  launchAtStartup: true,
  statsBracket: null,
  language: "fr",
  myRiotId: "",
  importRunes: true,
  importSpells: true,
  importItems: true,
  notifications: true,
  closeToTray: true,
  onboardingDone: true,
  updateMode: "auto",
  overlayEnabled: false,
  overlayGoldEnabled: false,
  loadingScreenEnabled: false,
  championPool: { top: [], jungle: [], mid: [], adc: [], support: [] },
  banList: [],
  focusOnSelect: false,
  focusBackToLeague: false,
  hideHovers: false,
  alwaysMatchup: false,
  poolAny: [],
  overlayDetails: false,
  overlaySolid: false,
  overlayOpacity: 0,
  recordingClipsOnly: false,
  recordingClipMinutes: 0,
  recordingQuality: 0,
  hardwareAcceleration: true,
  notifyReadyCheck: true,
  notifyImportDone: true,
  notifyImportFailed: true,
  overlayPosition: null,
  overlayScale: 0,
  region: "euw",
  recordingEnabled: false,
  recordingMaxGb: 0,
  overlaySkillX: 0,
  overlaySkillY: 0,
  overlaySkillScale: 0,
  animations: true,
  sendErrors: true,
  startTab: "home",
  accounts: [],
  activeAccount: null,
  ...over,
});

// ---- Profil et historique ----

const CHAMPIONS: [number, string, string][] = [
  [103, "Ahri", "Ahri"],
  [222, "Jinx", "Jinx"],
  [412, "Thresh", "Thresh"],
  [64, "LeeSin", "Lee Sin"],
  [266, "Aatrox", "Aatrox"],
  [62, "MonkeyKing", "Wukong"],
  [157, "Yasuo", "Yasuo"],
  [122, "Darius", "Darius"],
  [51, "Caitlyn", "Caitlyn"],
  [89, "Leona", "Leona"],
  [69, "Cassiopeia", "Cassiopeia"],
  [61, "Orianna", "Orianna"],
];
const ITEMS: [number, string][] = [
  [6655, "Compagnon de Luden"],
  [4645, "Fléau d'ombre"],
  [3089, "Coiffe de Rabadon"],
  [3020, "Chaussures du sorcier"],
  [3157, "Sablier de Zhonya"],
  [3135, "Bâton du vide"],
  [3340, "Totem invisible"],
  [3364, "Lentille de l'oracle"],
  [1058, "Baguette trop grosse"],
];

export const sampleCatalog = (): Catalog => ({
  championStats: {},
  language: "fr",
  version: VERSION,
  championNames: Object.fromEntries(CHAMPIONS.map(([id, , n]) => [id, n])),
  championImages: Object.fromEntries(
    CHAMPIONS.map(([id, key]) => [id, `${DDRAGON}/cdn/${VERSION}/img/champion/${key}.png`]),
  ),
  itemNames: Object.fromEntries(ITEMS),
  itemIcons: Object.fromEntries(ITEMS.map(([id]) => [id, `${DDRAGON}/cdn/${VERSION}/img/item/${id}.png`])),
  spellNames: {
    4: "Saut éclair",
    14: "Embrasement",
    12: "Téléportation",
    11: "Châtiment",
  },
  spellIcons: {
    4: `${DDRAGON}/cdn/${VERSION}/img/spell/SummonerFlash.png`,
    14: `${DDRAGON}/cdn/${VERSION}/img/spell/SummonerDot.png`,
    12: `${DDRAGON}/cdn/${VERSION}/img/spell/SummonerTeleport.png`,
    11: `${DDRAGON}/cdn/${VERSION}/img/spell/SummonerSmite.png`,
  },
  runeNames: {
    ...sampleLabels().runeNames,
    8000: "Précision",
    8005: "Attaque soutenue",
  },
  runeIcons: sampleLabels().runeIcons,
  runeTrees: [
    { id: 8100, slots: [[8112], [8139], [8138], [8106]] },
    { id: 8200, slots: [[], [8210], [8237]] },
  ],
  itemGold: { 1056: 400, 2003: 50, 6655: 2850, 4645: 3200, 3089: 3600, 3020: 1100 },
  itemFrom: {},
  runeTexts: {},
  itemTexts: { 6655: "100 puissance\n600 mana\nAide de Luden : dégâts en plus." },
});

export const ME_PUUID = "puuid-me";

export const sampleProfile = (over: Partial<PlayerProfile> = {}): PlayerProfile => ({
  fetchedAtMs: Date.now() - 3 * 60_000,
  puuid: ME_PUUID,
  gameName: "Lavande",
  tagLine: "EUW",
  summonerLevel: 312,
  profileIconId: 5367,
  solo: {
    queue: "solo",
    tier: "EMERALD",
    division: "II",
    lp: 64,
    wins: 58,
    losses: 49,
  },
  flex: {
    queue: "flex",
    tier: "PLATINUM",
    division: "I",
    lp: 12,
    wins: 9,
    losses: 11,
  },
  topChampions: [
    {
      championId: 103,
      championName: "Ahri",
      games: 8,
      wins: 5,
      kills: 62,
      deaths: 28,
      assists: 71,
    },
    {
      championId: 61,
      championName: "Orianna",
      games: 5,
      wins: 3,
      kills: 31,
      deaths: 19,
      assists: 45,
    },
    {
      championId: 69,
      championName: "Cassiopeia",
      games: 4,
      wins: 1,
      kills: 22,
      deaths: 24,
      assists: 18,
    },
    {
      championId: 157,
      championName: "Yasuo",
      games: 2,
      wins: 2,
      kills: 19,
      deaths: 9,
      assists: 8,
    },
    {
      championId: 62,
      championName: "MonkeyKing",
      games: 1,
      wins: 0,
      kills: 3,
      deaths: 7,
      assists: 4,
    },
  ],
  recent: { games: 20, wins: 11 },
  ...over,
});

const ROLES: Role[] = ["top", "jungle", "mid", "adc", "support"];
const QUEUES = [420, 420, 420, 440, 450, 420, 400];

function participant(i: number, n: number, team: number, win: boolean, me: boolean, mePuuid: string): MatchParticipant {
  const [championId, championName] = me
    ? CHAMPIONS[[0, 11, 10, 0, 6][n % 5]!]!
    : CHAMPIONS[(i + n * 3) % CHAMPIONS.length]!;
  const seed = (i * 7 + n * 13) % 11;
  return {
    puuid: me ? mePuuid : `p-${n}-${i}`,
    gameName: me
      ? "Lavande"
      : ["Kestrel", "Mira", "Tobi", "Sable", "Orage", "Nox", "Pivoine", "Ruse", "Vega"][(i + n) % 9]!,
    tagLine: me ? "EUW" : ["EUW", "0042", "FR1", "LAV"][(i + n) % 4]!,
    championId,
    championName,
    championLevel: 12 + (seed % 6),
    teamId: team,
    role: ROLES[i % 5]!,
    win,
    kills: me ? [9, 3, 12, 6, 2][n % 5]! : seed,
    deaths: me ? [3, 7, 4, 5, 9][n % 5]! : 2 + (seed % 7),
    assists: me ? [8, 11, 6, 14, 4][n % 5]! : 3 + ((seed * 3) % 12),
    cs: i % 5 === 4 ? 30 + seed : 150 + seed * 9 + (me ? 40 : 0),
    gold: 9000 + seed * 650,
    damage: 9000 + seed * 2700 + (me ? 6000 : 0),
    items: [6655, 3020, 4645, seed % 2 ? 3089 : 0, seed % 3 ? 3157 : 1058, 0, i % 5 === 4 ? 3364 : 3340],
    spells: i % 5 === 1 ? [4, 11] : [4, me ? 14 : 12],
    keystone: 8112,
    secondaryStyle: 8200,
    visionScore: 10 + seed * 3,
    wardsPlaced: seed,
    wardsKilled: seed % 4,
    controlWardsPlaced: seed % 3,
    damageTaken: 12000 + seed * 1500,
    damageMitigated: 4000 + seed * 500,
    healing: seed * 300,
    healsOnAllies: 0,
    objectiveDamage: seed * 800,
    turretDamage: seed * 400,
    turretsDestroyed: seed % 3,
    inhibitorsDestroyed: 0,
    dragons: seed % 2,
    barons: 0,
    doubleKills: seed % 3,
    tripleKills: 0,
    quadraKills: 0,
    pentaKills: 0,
    largestMultiKill: seed % 3 + 1,
    largestKillingSpree: (seed % 7) + 2,
    firstBlood: false,
    firstBloodAssist: false,
    firstTower: false,
    primaryStyle: 8100,
    perks: [8112, 8126, 8138, 8135, 8226, 8210],
    statShards: [5008, 5008, 5011],
    extras: {
      spellCasts: [90 + seed, 40 + seed, 60 + seed, 6 + (seed % 5)],
      summonerCasts: [4, 3],
      pings: [1, 0, seed % 7, seed % 5, 0, 2, 1, 0],
      largestKillingSpree: (seed % 6) + 2,
      killingSprees: seed % 3,
      largestCritical: seed * 30,
      physicalDamage: 4000 + seed * 700,
      magicDamage: 6000 + seed * 500,
      trueDamage: seed * 100,
      ccTimeS: seed * 3,
      timeDeadS: 40 + seed * 7,
      longestAliveS: 300 + seed * 20,
      goldSpent: 9000 + seed * 400,
      itemsPurchased: 14 + (seed % 6),
      consumablesPurchased: seed % 5,
      jungleCs: seed % 4,
    },
  };
}

/** Partie n° `n` (0 = la plus récente) ; une partie sur 3 perdue, la 7e annulée. */
export function sampleMatch(n: number, now = Date.now(), puuid = ME_PUUID): MatchSummary {
  const win = n % 3 !== 1;
  const remake = n === 6;
  const durationS = remake ? 214 : 1500 + ((n * 137) % 900);
  const participants = Array.from({ length: 10 }, (_, i) => {
    const team = i < 5 ? 100 : 200;
    const me = i === 2;
    return participant(i, n, team, (team === 100) === win && !remake, me, puuid);
  });
  return {
    matchId: `EUW1_${7400000 - n}`,
    queueId: QUEUES[n % QUEUES.length]!,
    gameCreation: now - (n * 5 + 2) * 3600_000 + n * 600_000,
    durationS,
    remake,
    participants,
    teams: [
      { teamId: 100, bans: [157, 222], towers: 9, inhibitors: 2, dragons: 3, barons: 1, heralds: 1, grubs: 4 },
      { teamId: 200, bans: [412], towers: 3, inhibitors: 0, dragons: 1, barons: 0, heralds: 0, grubs: 2 },
    ],
  };
}

/** 28 parties au total : la page 2 en a 8. */
export function sampleHistory(start = 0, puuid = ME_PUUID, now = Date.now()): HistoryPage {
  const total = 28;
  const end = Math.min(total, start + 20);
  return {
    puuid,
    start,
    matches: Array.from({ length: Math.max(0, end - start) }, (_, k) => sampleMatch(start + k, now, puuid)),
    hasMore: end < total,
    scores: [],
    average: null,
  };
}

/** Chronologie inventée d'une partie : chacun tue son vis-à-vis, achète et vend. */
export function sampleTimeline(): MatchTimeline {
  const ten = Array.from({ length: 10 }, (_, i) => i);
  return {
    kills: ten.map((i) => ten.map((j) => (i < 5 === j < 5 ? 0 : (i + 2 * j) % 3))),
    executions: ten.map((i) => (i === 7 ? 1 : 0)),
    items: ten.map((i) => [
      { atMs: 15_000 + i * 1000, itemId: 1058, sold: false },
      { atMs: 400_000 + i * 1000, itemId: 3020, sold: false },
      { atMs: 900_000 + i * 1000, itemId: 1058, sold: true },
    ]),
  };
}

/** Rangs actuels inventés : un non classé (7) et un joueur non lu (9). */
export function sampleMatchRanks(): MatchRanks {
  const tiers = ["GOLD", "PLATINUM", "SILVER", "EMERALD"];
  return {
    currentRank: Array.from({ length: 10 }, (_, i) => {
      if (i === 9) return null;
      const solo = i === 7 ? null : { queue: "solo" as const, tier: tiers[i % 4], division: "II", lp: 10 + i * 7, wins: 40 + i, losses: 35 };
      return { solo, flex: null };
    }),
    partial: true,
  };
}

export function sampleLp(puuid = ME_PUUID, now = Date.now()): LpHistory {
  // Platine I → Émeraude IV → Émeraude III → Émeraude II, avec des creux.
  const steps: [string, string, number][] = [
    ["PLATINUM", "I", 62],
    ["PLATINUM", "I", 81],
    ["PLATINUM", "I", 66],
    ["PLATINUM", "I", 92],
    ["EMERALD", "IV", 0],
    ["EMERALD", "IV", 21],
    ["EMERALD", "IV", 4],
    ["EMERALD", "IV", 27],
    ["EMERALD", "IV", 48],
    ["EMERALD", "IV", 69],
    ["EMERALD", "IV", 52],
    ["EMERALD", "IV", 77],
    ["EMERALD", "IV", 98],
    ["EMERALD", "III", 19],
    ["EMERALD", "III", 41],
    ["EMERALD", "III", 22],
    ["EMERALD", "III", 45],
    ["EMERALD", "III", 68],
    ["EMERALD", "III", 90],
    ["EMERALD", "II", 11],
    ["EMERALD", "II", 34],
    ["EMERALD", "II", 17],
    ["EMERALD", "II", 41],
    ["EMERALD", "II", 64],
  ];
  return {
    puuid,
    points: steps.map(([tier, division, lp], i) => ({
      at: now - (steps.length - 1 - i) * 9 * 3600_000,
      tier,
      division,
      lp,
      wins: 40 + i,
      losses: 38 + Math.floor(i / 2),
    })),
  };
}

// ---- Accueil ----

export const tierEntry = (championId: number, role: TierEntry["role"], over: Partial<TierEntry> = {}): TierEntry => ({
  championId,
  role,
  games: 420,
  winRate: 0.53,
  pickRate: 0.08,
  banRate: 0.04,
  grade: "A",
  score: 0.5,
  winRateDelta: 0.012,
  pickRateDelta: 0.003,
  offMeta: false,
  ...over,
});

export const sampleHome = (over: Partial<HomeResponse> = {}): HomeResponse => ({
  patch: "26.10",
  previousPatch: "26.9",
  bracket: "DIAMOND",
  bracketMax: null,
  matches: 4200,
  totalMatches: 18_402,
  crawler: {
    status: "ok",
    lastMatchAt: "2026-12-19T10:00:00Z",
    matchesStored24h: 900,
    callsLastHour: { crawler: 3000, players: 40 },
    pendingPlayers: [],
    playersCrawled: 1200,
    matchesStored: 18_402,
    matchesSkipped: 300,
    alerts: [],
  },
  topByRole: [
    { role: "mid", entries: [tierEntry(103, "mid", { grade: "S" }), tierEntry(61, "mid")] },
    { role: "top", entries: [tierEntry(266, "top")] },
  ],
  rising: [tierEntry(103, "mid", { winRateDelta: 0.021 })],
  falling: [tierEntry(61, "mid", { winRateDelta: -0.018 })],
  mostBanned: [{ championId: 266, banRate: 0.31, bans: 1300 }],
  ...over,
});

export const sampleTierlist = (over: Partial<TierListResponse> = {}): TierListResponse => ({
  patch: "26.10",
  previousPatch: "26.9",
  role: null,
  bracket: "DIAMOND",
  bracketMax: null,
  matches: 4200,
  entries: [
    tierEntry(103, "mid", { grade: "S", score: 0.9, games: 900, winRate: 0.54, pickRate: 0.12 }),
    tierEntry(103, "support", { grade: "C", score: 0.2, games: 100, winRate: 0.49, pickRate: 0.02, winRateDelta: -0.01 }),
    tierEntry(61, "mid", { grade: "A", score: 0.6, games: 500, winRate: 0.51, banRate: 0.1 }),
    tierEntry(266, "top", { grade: "B", score: 0.4, games: 300, winRate: 0.5, winRateDelta: null }),
  ],
  ...over,
});

export const ladderEntry = (rank: number, over: Partial<LadderEntry> = {}): LadderEntry => ({
  rank,
  puuid: `puuid-l${rank}`,
  gameName: `Joueur${rank}`,
  tagLine: "EUW",
  tier: rank <= 5 ? "CHALLENGER" : "GRANDMASTER",
  lp: 1200 - rank * 10,
  wins: 200 - rank,
  losses: 150,
  games: 350 - rank,
  winRate: 0.57,
  profileIconId: 10 + rank,
  mainRole: null,
  topChampions: [],
  kda: null,
  pro: false,
  ...over,
});

export const sampleLadder = (over: Partial<LadderResponse> = {}): LadderResponse => ({
  queue: "solo",
  region: "euw1",
  updatedAt: 1_766_000_000_000,
  total: 15,
  podium: [1, 2, 3].map((r) => ladderEntry(r)),
  entries: Array.from({ length: 12 }, (_, i) => ladderEntry(i + 4, i === 0 ? { gameName: null, tagLine: null } : {})),
  roleFilterAvailable: false,
  roleKnown: 0,
  proAvailable: false,
  matched: 15,
  ...over,
});

/** Notes d'exemple pour chaque partie d'une page : 60 + n pour le joueur, MVP sur la première partie gagnée. */
export function withScores(page: HistoryPage): HistoryPage {
  const scores: MatchScores[] = page.matches.map((m, n) => ({
    matchId: m.matchId,
    players: m.participants.map((p, i) => ({
      puuid: p.puuid,
      score: (p.puuid === page.puuid ? 60 + (n % 30) : 40 + i) / 10,
      points: p.puuid === page.puuid ? 60 + (n % 30) : 40 + i,
      rank: i + 1,
      axes: { combat: null, survival: null, vision: null, objectives: null, farm: null },
      bestOfTeam: n === 0 && p.puuid === page.puuid,
      badge: n === 0 && p.puuid === page.puuid ? ("mvp" as const) : null,
    })),
  }));
  return { ...page, scores };
}

export const sampleRotation = (over: Partial<ChampionRotation> = {}): ChampionRotation => ({
  freeChampionIds: [103, 222, 412],
  freeChampionIdsForNewPlayers: [266, 64],
  maxNewPlayerLevel: 10,
  ...over,
});

export const samplePatchChanges = (over: Partial<PatchChanges> = {}): PatchChanges => ({
  patch: "26.10",
  previousPatch: "26.9",
  champions: [
    { championId: 103, name: "Ahri", stats: [{ stat: "armor", before: 18, after: 20 }, { stat: "hp", before: 590, after: 570 }] },
    { championId: 266, name: "Aatrox", stats: [{ stat: "mystere", before: 1, after: 2 }] },
  ],
  items: [
    { itemId: 3089, name: "Coiffe de Rabadon", kind: "changed", goldBefore: 3600, goldAfter: 3500, stats: [{ stat: "FlatMagicDamageMod", before: 120, after: 110 }] },
    { itemId: 9999, name: "Nouvel objet", kind: "added", goldBefore: null, goldAfter: 2500, stats: [] },
  ],
  ...over,
});

/** Partie en cours : moi (puuid-me) en bleu, un bot en rouge, un joueur masqué. */
export const sampleLiveGame = (over: Partial<LiveGame> = {}): LiveGame => ({
  gameId: 1,
  queueId: 420,
  gameMode: "CLASSIC",
  mapId: 11,
  startedAtMs: 1_766_000_000_000,
  lengthS: 725,
  bans: [
    { championId: 266, teamId: 100, pickTurn: 1 },
    { championId: 0, teamId: 100, pickTurn: 2 },
    { championId: 64, teamId: 200, pickTurn: 6 },
  ],
  participants: Array.from({ length: 10 }, (_, i) => ({
    puuid: i === 2 ? ME_PUUID : `puuid-live${i}`,
    riotId: i === 9 ? null : { gameName: i === 2 ? "Lavande" : `Joueur${i}`, tagLine: "EUW" },
    championId: [103, 222, 412, 64, 266, 62, 157, 122, 61, 103][i]!,
    teamId: i < 5 ? 100 : 200,
    spell1Id: 4,
    spell2Id: 14,
    profileIconId: 10,
    bot: i === 8,
    keystoneId: null,
    primaryStyle: null,
    subStyle: null,
  })),
  ...over,
});

export const sampleLiveDetails = (over: Partial<LiveDetails> = {}): LiveDetails => ({
  gameId: 1,
  partial: false,
  players: Array.from({ length: 10 }, (_, i) => ({
    puuid: i === 2 ? ME_PUUID : `puuid-live${i}`,
    solo: i === 3 ? null : { queue: "solo" as const, tier: "EMERALD", division: "II", lp: 40 + i, wins: 50, losses: 40 },
    flex: null,
    mastery: { level: 7, points: 123_456 },
  })),
  ...over,
});

export const sampleLiveTags = (over: Partial<LiveTags> = {}): LiveTags => ({
  gameId: 1,
  partial: false,
  players: [
    {
      puuid: "puuid-live0",
      tags: [
        { kind: "at_home", value: 12, games: 20 },
        { kind: "on_fire", value: 4, games: 20 },
        { kind: "in_the_dark", value: 0.3, games: 19 },
      ],
      form: [true, true, true, true, false, true, false, false, true, true],
      wins: 12,
      games: 20,
    },
    {
      puuid: "puuid-live1",
      tags: [{ kind: "tilt", value: 6, games: 18 }, { kind: "tourist", value: 0, games: 18 }],
      form: [false, false, false, false, false, false, true, false, true, true],
      wins: 7,
      games: 18,
    },
    { puuid: "puuid-live3", tags: [{ kind: "old_friend", value: 4, games: 6 }], form: [true, false, true], wins: 2, games: 3 },
    { puuid: "puuid-live5", tags: [], form: [true, false, true, false, true, true], wins: 4, games: 6 },
  ],
  ...over,
});

export const sampleRecap = (over: Partial<Recap> = {}): Recap => ({
  gameId: 7000000001,
  queueId: 420,
  win: true,
  remake: false,
  custom: false,
  durationS: 1835,
  championId: 99,
  gameName: "Lavande",
  tagLine: "EUW",
  kills: 8,
  deaths: 2,
  assists: 11,
  cs: 192,
  gold: 13250,
  damage: 28100,
  visionScore: 23,
  level: 16,
  items: [3157, 3020],
  lp: null,
  ...over,
});

const day = (year: number, month: number) => new Date(year, month - 1, 10, 12).getTime();

const skin = (
  championId: number,
  num: number,
  name: string,
  rarity: SkinRarity | null,
  line: string | null,
  priceRp: number | null,
  over: Partial<{ owned: boolean; legacy: boolean | null; worlds: boolean; acquiredAtMs: number | null }> = {},
) => ({
  id: championId * 1000 + num,
  championId,
  name,
  rarity,
  line,
  priceRp,
  owned: false,
  legacy: false,
  worlds: false,
  acquiredAtMs: null,
  ...over,
});

/** Collection d'exemple : 2 champions sur 4, 2 skins sur 4 (noms inventés). */
export const sampleCollection = (over: Partial<Collection> = {}): Collection => ({
  capturedAtMs: new Date(2026, 11, 20, 18, 5).getTime(),
  puuid: "puuid-me",
  riotId: { gameName: "Lavande", tagLine: "EUW" },
  champions: [
    { id: 103, name: "Ahri", owned: true, acquiredAtMs: day(2024, 5) },
    { id: 222, name: "Jinx", owned: true, acquiredAtMs: null },
    { id: 412, name: "Thresh", owned: false, acquiredAtMs: null },
    { id: 28, name: "Évelynn", owned: false, acquiredAtMs: null },
  ],
  skins: [
    skin(103, 1, "Ahri des prés", "epic", "Prairies", 1350, { owned: true, acquiredAtMs: day(2025, 3) }),
    skin(103, 2, "Ahri d'argent", "legendary", "Argent", 1820, { legacy: true, worlds: true }),
    skin(222, 1, "Jinx givrée", "standard", "Hiver", null, { owned: true, worlds: true, acquiredAtMs: day(2026, 1) }),
    skin(28, 1, "Évelynn d'été", "epic", "Prairies", 1350),
  ],
  wards: [
    { id: 0, name: "Balise par défaut", owned: true, image: "data:image/png;base64,iVBORw0KGgo=" },
    { id: 12, name: "Balise hivernale", owned: false, image: "data:image/png;base64,iVBORw0KGgo=" },
    { id: 14, name: "Balise étoilée", owned: true, image: null },
  ],
  ...over,
});

export const sampleKit = (): Ability[] =>
  ["P", "Q", "W", "E", "R"].map((key, i) => ({
    key,
    name: ["Essence", "Orbe", "Lucioles", "Charme", "Assaut"][i]!,
    description: `Description de ${key}.`,
    image: `${DDRAGON}/cdn/${VERSION}/img/spell/Ahri${key}.png`,
  }));

export const sampleDetails = (over: Partial<ChampionDetails> = {}): ChampionDetails => ({
  championId: 103,
  role: "mid",
  patch: "26.10",
  fromPreviousPatch: false,
  bracket: "DIAMOND",
  bracketMax: null,
  games: 1000,
  perks: [
    { value: 8112, games: 700, winRate: 0.53 },
    { value: 8139, games: 500, winRate: 0.51 },
  ],
  shards: [[{ value: 5008, games: 800, winRate: 0.52 }], [{ value: 5008, games: 600, winRate: 0.5 }], [{ value: 5001, games: 400, winRate: 0.5 }]],
  spells: [{ value: [4, 14], games: 800, winRate: 0.526 }],
  skillOrders: [{ value: ["Q", "E", "W"], games: 650, winRate: 0.53 }],
  boots: [{ value: 3020, games: 620, winRate: 0.527 }],
  startItems: [{ value: [1056, 2003, 2003], games: 700, winRate: 0.525 }],
  itemPairs: [{ value: [6655, 4645], games: 300, winRate: 0.55 }],
  itemTriples: [{ value: [6655, 4645, 3089], games: 4, winRate: 0.75 }],
  completedItems: [],
  itemQuads: [],
  itemQuints: [],
  primaryPerks: [],
  secondaryPerks: [],
  itemSlots: [[{ value: 6655, games: 600, winRate: 0.54 }], [{ value: 4645, games: 300, winRate: 0.55 }], [{ value: 3089, games: 100, winRate: 0.6 }]],
  byDuration: [
    { fromMin: 15, games: 100, winRate: 0.48 },
    { fromMin: 25, games: 500, winRate: 0.53 },
    { fromMin: 40, games: 50, winRate: 0.51 },
  ],
  daily: [
    { day: Date.UTC(2026, 11, 18), patch: "26.9", games: 120, winRate: 0.51, pickRate: 0.08, banRate: 0.05 },
    { day: Date.UTC(2026, 11, 19), patch: "26.10", games: 180, winRate: 0.53, pickRate: 0.09, banRate: 0.06 },
  ],
  ...over,
});

/** Âmes inventées : une sous le minimum d'un côté. */
export const sampleSouls = (): ChampionSouls => ({
  championId: 103, role: "mid", patch: "26.10", fromPreviousPatch: false, bracket: "DIAMOND", bracketMax: null,
  games: 412, sinceMs: Date.now() - 6 * 86_400_000, noSoul: 251, minGames: 30,
  souls: [
    { element: "FIRE", taken: { games: 46, wins: 39 }, conceded: { games: 41, wins: 9 } },
    { element: "HEXTECH", taken: { games: 33, wins: 27 }, conceded: null },
  ],
});

/** Sommes inventées : une ligne sous le minimum. */
export const sampleStudioOverview = (): StudioOverview => ({
  patch: "26.10", patches: ["26.10", "26.9"], matches: 72_800,
  ranks: (["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] as const).map((tier, i) => ({ tier, games: [3000, 1970, 5000, 6200, 7550, 9400, 11800, 12100, 9100, 6680][i]! })),
  bans: [{ championId: 103, bans: 22_000 }, { championId: 64, bans: 17_400 }, { championId: 412, bans: 9_100 }],
  hours: [2676, 1897, 1285, 880, 656, 610, 790, 1200, 1900, 2500, 2900, 3300, 3700, 3900, 4100, 4400, 4800, 5200, 5600, 5900, 5800, 5100, 4200, 3300],
  icons: [{ iconId: 29, players: 57 }, { iconId: 7, players: 25 }, { iconId: 1151, players: 18 }],
  iconPlayers: 1280,
});

export const sampleStudio = (over: Partial<StudioResponse> = {}): StudioResponse => {
  const by = over.by ?? "champion";
  const row = (championId: number | null, tier: "GOLD" | "DIAMOND" | null, games: number, value: number) => ({ championId, tier, games, value, perMinute: null });
  const rows = by === "champion"
    ? [row(103, null, 412, 7.4), row(64, null, 233, 6.1), row(412, null, 12, 2.3)]
    : [row(null, "GOLD", 1200, 6.3), row(null, "DIAMOND", 900, 5.8)];
  return {
    metric: "kills", by, role: null, bracket: by === "tier" ? "ALL" : "DIAMOND", bracketMax: null,
    patch: "26.10", sinceMs: Date.now() - 6 * 86_400_000, minGames: 30, unit: "count", rows, patches: ["26.10"],
    ...over,
  };
};

/** Joueurs inventés ; le second sans nom connu. */
export const sampleModeTierList = (over: Partial<ModeTierList> = {}): ModeTierList => ({
  mode: "aram",
  patch: "26.10",
  role: null,
  matches: 4200,
  sinceMs: Date.UTC(2026, 4, 14),
  minGames: 100,
  champions: [
    { championId: 22, games: 410, wins: 221, presence: 0.098, pentas: 6 },
    { championId: 99, games: 385, wins: 196, presence: 0.092, pentas: 1 },
    { championId: 103, games: 240, wins: 113, presence: 0.057, pentas: 2 },
  ],
  ...over,
});

export const sampleModeChampion = (over: Partial<ModeChampionStats> = {}): ModeChampionStats => ({
  mode: "aram",
  patch: "26.10",
  championId: 22,
  role: null,
  matches: 4200,
  sinceMs: Date.UTC(2026, 4, 14),
  games: 410,
  wins: 221,
  presence: 0.098,
  pentas: 6,
  lowData: false,
  minGames: 100,
  minChoiceGames: 30,
  finalItems: [
    { ids: [6672], games: 260, wins: 147 },
    { ids: [3006], games: 231, wins: 122 },
  ],
  keystones: [{ ids: [8008], games: 305, wins: 168 }],
  spells: [{ ids: [4, 32], games: 290, wins: 160 }],
  ...over,
});

const proSource = () => ({
  name: "Leaguepedia",
  url: "https://lol.fandom.com",
  license: "CC BY-SA 3.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
  fetched: "2026-12-23",
});

/** Joueurs inventés : aucune personne réelle dans les données d'exemple. */
export const sampleProList = (): ProList => ({
  players: [
    { player: "Exemple Un", team: "Équipe Lavande", role: "Mid", regions: ["euw", "kr"], probable: false, games: 24, lastPlayedMs: 1_798_050_000_000 },
    { player: "Exemple Deux", team: "Équipe Prune", role: "Top", regions: ["euw"], probable: true, games: 0, lastPlayedMs: null },
  ],
  source: proSource(),
});

export const sampleProBuilds = (over: Partial<ProBuilds> = {}): ProBuilds => ({
  championId: 103,
  games: [
    {
      player: "Exemple Un", team: "Équipe Lavande", region: "kr", probable: false, role: "mid", championId: 103, opponentChampionId: 238,
      win: true, kills: 9, deaths: 2, assists: 7, primaryStyleId: 8100, subStyleId: 8200,
      perkIds: [8112, 8139, 8138, 8135, 8210, 8237], shardIds: [5008, 5008, 5001], spells: [4, 14],
      items: [3089, 3020, 3157], trinket: 3364, durationS: 1710, playedAtMs: 1_798_050_000_000, patch: "26.14",
    },
    {
      player: "Exemple Deux", team: "Équipe Prune", region: "euw", probable: true, role: "mid", championId: 103, opponentChampionId: null,
      win: false, kills: 3, deaths: 6, assists: 4, primaryStyleId: 8100, subStyleId: 8300,
      perkIds: [8112, 8139, 8138, 8135, 8304, 8347], shardIds: [5008, 5008, 5001], spells: [4, 12],
      items: [3020], trinket: null, durationS: 1980, playedAtMs: 1_797_960_000_000, patch: "26.14",
    },
  ],
  source: proSource(),
  ...over,
});

export const sampleChampionPlayers = (over: Partial<ChampionPlayers> = {}): ChampionPlayers => ({
  championId: 103, minGames: 10, total: 2,
  players: [
    { rank: 4, tier: "CHALLENGER", lp: 1412, gameName: "Exemple", tagLine: "EUW", championId: 103, games: 31, wins: 19, playerGames: 40, share: 0.775, kda: 3.4, sinceMs: Date.now() - 12 * 86_400_000, mostly: true },
    { rank: 58, tier: "GRANDMASTER", lp: 610, gameName: null, tagLine: null, championId: 103, games: 11, wins: 5, playerGames: 44, share: 0.25, kda: null, sinceMs: null, mostly: false },
  ],
  ...over,
});

export const sampleSynergies = (): ChampionSynergies => ({
  championId: 103,
  role: "mid",
  patch: "26.10",
  fromPreviousPatch: false,
  partners: [
    { championId: 64, role: "jungle", games: 120, winRate: 0.58 },
    { championId: 412, role: "support", games: 90, winRate: 0.44 },
  ],
});

export const sampleDuo = (over: Partial<DuoResponse> = {}): DuoResponse => ({
  patch: "26.10",
  bracket: "DIAMOND",
  bracketMax: null,
  first: "mid",
  second: "jungle",
  pairs: [
    { first: 103, second: 64, games: 420, winRate: 0.561, synergy: 0.034 },
    { first: 61, second: 64, games: 80, winRate: 0.49, synergy: -0.012 },
  ],
  ...over,
});

/** Bans proposés inventés, du gain le plus fort au plus faible. */
export const sampleBans = (over: Partial<BanSuggestions> = {}): BanSuggestions => ({
  patch: "26.24",
  roles: ["mid"],
  minGames: 50,
  entries: [157, 238, 55, 91, 7, 105, 84, 245].map((championId, i) => {
    const winRate = 0.56 - i * 0.008;
    const pickRate = 0.14 - i * 0.01;
    return { championId, games: 900 - i * 60, winRate, pickRate, gain: (winRate - 0.5) * pickRate };
  }),
  ...over,
});

export const sampleAverages = (over: Partial<RankAverages> = {}): RankAverages => ({
  championId: 103,
  role: "mid",
  patch: "26.10",
  fromPreviousPatch: false,
  bracket: "DIAMOND",
  bracketMax: null,
  games: 900,
  lowData: false,
  durationS: 1820,
  kills: 6.1,
  deaths: 4.8,
  assists: 7.3,
  csPerMin: 7.8,
  goldPerMin: 410,
  damagePerMin: 720,
  damageTakenPerMin: 540,
  visionPerMin: 0.9,
  ...over,
});
