// Données d'exemple réalistes, partagées par les tests et la page de démo (`demo.html`).
// Non importé par `main.tsx` : absent du build de production.
import type { AppState } from "./generated/AppState";
import type { ChampionStats } from "./generated/ChampionStats";
import type { Labels } from "./generated/Labels";
import type { Settings } from "./generated/Settings";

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
  ...over,
});

export const sampleSettings = (over: Partial<Settings> = {}): Settings => ({
  serverUrl: "http://localhost:8787",
  accessKey: "",
  autoImport: true,
  flashKey: "F",
  launchAtStartup: true,
  statsBracket: null,
  ...over,
});
