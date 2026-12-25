// La mission suit le joueur : bilan de la partie montrée, puis rappel avant la suivante.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { ME_PUUID, sampleCatalog, sampleSettings, sampleState } from "../../fixtures";
import type { AppState } from "../../generated/AppState";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import type { MatchSummary } from "../../generated/MatchSummary";
import { fakeBridge, sampleAccount } from "../../testing";
import { lensMatch } from "../lens/test-matches";
import { forgetMission, missionVerdict, saveMission, storedMission, type MissionId } from "./mission";
import PostGame from "./PostGame";

const DAY = 86_400_000;
/** Mon Riot ID, et celui d'un autre compte. */
const MINE = { gameName: "Lavande", tagLine: "EUW" };
const OTHER = { gameName: "Autre", tagLine: "EUW" };
/** Une partie sans autre défaut que, selon `deaths`, les morts. */
const game = (n: number, deaths: number, over: Partial<MatchSummary> = {}) => {
  const me: Partial<MatchParticipant> = { deaths, controlWardsPlaced: 2, cs: 260, kills: 12, assists: 12, visionScore: 60 };
  return lensMatch(n, { ...over, me });
};
/** La n° 0 est la partie montrée ; les dix d'avant ont `before` morts. */
const history = (now: number, before = 9) => [game(0, now), ...Array.from({ length: 10 }, (_, i) => game(i + 1, before))];

/** La mission annoncée après la partie d'avant (la n° 1). */
const told = (id: MissionId = "deaths", at = history(3)[1]!.gameCreation) => saveMission(MINE, id, at);

afterEach(() => localStorage.clear());

describe("mission : tenue ou manquée dans la partie montrée", () => {
  const verdict = (list: MatchSummary[], shown = list[0]!) => {
    told();
    return missionVerdict(list, ME_PUUID, shown);
  };

  it("tenue", () => {
    expect(verdict(history(3))).toEqual({ id: "deaths", held: true });
  });

  it("manquée", () => {
    expect(verdict(history(8))).toEqual({ id: "deaths", held: false });
  });

  it("la partie montrée ne choisit pas sa propre mission", () => {
    // Quatre manquées avant, une de plus aujourd'hui : le seuil n'était pas atteint avant.
    const list = [game(0, 9), ...Array.from({ length: 5 }, (_, i) => game(i + 1, i < 2 ? 9 : 2))];
    expect(verdict(list)).toBeNull();
  });

  it("historique court : rien", () => {
    expect(verdict(history(3).slice(0, 5))).toBeNull();
  });

  it("partie ancienne : les parties suivantes ne comptent pas", () => {
    const list = history(3);
    expect(verdict(list, list.at(-1)!)).toBeNull();
  });

  it("partie refaite, ARAM ou éclair : rien", () => {
    for (const over of [{ remake: true }, { queueId: 450 }, { durationS: 300 }]) {
      expect(verdict([game(0, 3, over), ...history(3).slice(1)])).toBeNull();
    }
  });

  it("jamais annoncée : rien", () => {
    expect(missionVerdict(history(3), ME_PUUID, history(3)[0]!)).toBeNull();
  });

  it("une autre mission annoncée, ou celle d'avant 10 minutes : rien", () => {
    for (const id of ["cs", "early"] as const) {
      localStorage.clear();
      told(id);
      expect(missionVerdict(history(3), ME_PUUID, history(3)[0]!)).toBeNull();
    }
  });

  it("annoncée par la partie montrée ou plus tard, ou périmée avant elle : rien", () => {
    const shown = history(3)[0]!;
    for (const at of [shown.gameCreation, shown.gameCreation - 15 * DAY]) {
      localStorage.clear();
      told("deaths", at);
      expect(missionVerdict(history(3), ME_PUUID, shown)).toBeNull();
    }
  });

  it("autre joueur : rien", () => {
    const list = history(3);
    expect(missionVerdict(list, "puuid-autre", list[0]!)).toBeNull();
  });
});

describe("mission gardée sur ce PC", () => {
  it("par joueur, 14 jours à compter de sa partie", () => {
    saveMission(MINE, "deaths", 1000);
    expect(storedMission(MINE, 1000 + 14 * DAY)).toBe("deaths");
    expect(storedMission(MINE, 1001 + 14 * DAY)).toBeNull();
    expect(storedMission(OTHER, 1000)).toBeNull();
    forgetMission(MINE, 1000);
    expect(storedMission(MINE, 1000)).toBeNull();
  });

  it.each(["{", "null", '"deaths"', '{"id":"inconnue","at":1000}', '{"id":"deaths","at":"hier"}'])("donnée illisible %s : rien", (raw) => {
    localStorage.setItem("hpl.mission.lavande#euw", raw);
    expect(storedMission(MINE, 1000)).toBeNull();
  });
});

function recap(list: MatchSummary[], props: { coaching?: boolean; past?: boolean; keep?: boolean } = {}) {
  const bridge = fakeBridge(null);
  render(
    <BridgeContext.Provider value={bridge}>
      <PostGame open={{ match: list[0]!, puuid: ME_PUUID }} history={list} catalog={sampleCatalog()} tier={null} lp={18} onPlayer={vi.fn()} {...props} />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("après-partie", () => {
  it.each([
    ["la mission suivante est la même", 8, "manquée"],
    ["il n'y a plus de mission", 3, "tenue"],
  ])("la partie rouverte garde sa ligne : %s", (_, deaths, word) => {
    // Quatre manquées sur dix, dont la plus ancienne : celle-ci tenue, il n'en reste que trois.
    const list = deaths === 3 ? [game(0, 3), ...Array.from({ length: 10 }, (_, i) => game(i + 1, i < 3 || i === 9 ? 9 : 2))] : history(deaths);
    told("deaths", list[1]!.gameCreation);
    recap(list);
    expect(storedMission(MINE, list[0]!.gameCreation)).toBe(deaths === 3 ? null : "deaths");
    cleanup();
    recap(list);
    expect(screen.getByRole("banner")).toHaveTextContent(`Mission ${word}`);
  });

  it("sans mission annoncée, pas de ligne", () => {
    recap(history(3));
    expect(document.body).not.toHaveTextContent(/Mission (tenue|manquée)/);
  });

  it("la bannière dit si la mission est tenue", () => {
    told();
    const bridge = recap(history(3));
    expect(screen.getByRole("banner")).toHaveTextContent("Mission tenue : Reste sous 7 morts");
    expect(bridge.getHistory).not.toHaveBeenCalled();
  });

  it("ou manquée", () => {
    told();
    recap(history(8));
    expect(screen.getByRole("banner")).toHaveTextContent("Mission manquée : Reste sous 7 morts");
  });

  it("aucune ligne sans mission, ni pendant la partie suivante", () => {
    told();
    recap(history(3, 2));
    recap(history(3), { coaching: false });
    expect(document.body).not.toHaveTextContent(/Mission (tenue|manquée)/);
  });

  it("garde la prochaine mission, datée de la dernière partie", () => {
    const list = history(9);
    recap(list);
    expect(storedMission(MINE, list[0]!.gameCreation + 14 * DAY)).toBe("deaths");
    expect(storedMission(MINE, list[0]!.gameCreation + 14 * DAY + 1)).toBeNull();
  });

  it("une ancienne partie rouverte ne remplace pas la mission", () => {
    recap(history(9), { past: true });
    expect(storedMission(MINE, history(9)[0]!.gameCreation)).toBeNull();
  });

  it("une liste filtrée ne garde ni n'efface rien", () => {
    recap(history(9), { keep: false });
    expect(storedMission(MINE, history(9)[0]!.gameCreation)).toBeNull();
    saveMission(MINE, "deaths", Date.now() - DAY);
    recap(history(2, 2), { keep: false });
    expect(storedMission(MINE)).toBe("deaths");
  });

  it("des parties plus vieilles ne remplacent ni n'effacent la mission gardée", () => {
    const later = Date.now() + 30 * DAY;
    saveMission(MINE, "cs", later);
    recap(history(9));
    recap(history(2, 2));
    expect(storedMission(MINE, later)).toBe("cs");
  });

  it("plus rien à travailler : la mission gardée s'efface", () => {
    const list = history(2, 2);
    saveMission(MINE, "deaths", list[1]!.gameCreation);
    recap(list);
    expect(storedMission(MINE, list[0]!.gameCreation)).toBeNull();
  });

  it("les scores ont leurs en-têtes CS et or", () => {
    recap(history(3));
    const head = document.querySelector(".pg-cols")!;
    expect(head).toHaveTextContent("sbires");
    expect(head).toHaveTextContent("or");
    expect(head).toHaveAttribute("aria-hidden", "true");
  });
});

function selection(over: Partial<AppState>, account = sampleAccount()) {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null, labels: null, ...over }), sampleSettings(), {
    accounts: { accounts: [account], active: account.riotId },
  });
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return bridge;
}

describe("rappel à l'attente de sélection", () => {
  const line = "Ta mission : Reste sous 7 morts";

  it("la mission du compte actif est rappelée", async () => {
    saveMission(MINE, "deaths", Date.now() - DAY);
    selection({});
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it("compte lié par le client : son puuid n'est pas celui de l'API, la mission est là quand même", async () => {
    recap(history(9));
    cleanup();
    saveMission(MINE, "deaths", Date.now() + DAY);
    selection({}, sampleAccount("Lavande", { puuid: "uuid-du-client" }));
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it("périmée : rien", async () => {
    saveMission(MINE, "deaths", Date.now() - 15 * DAY);
    selection({});
    await screen.findByText("En attente d'une sélection de champion…");
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  it("un autre compte ne la voit pas", async () => {
    saveMission(OTHER, "deaths", Date.now());
    selection({});
    await screen.findByText("En attente d'une sélection de champion…");
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  it("rien pendant la partie", async () => {
    saveMission(MINE, "deaths", Date.now());
    selection({ phase: "inProgress" });
    // La partie a commencé : la Sélection laisse place à « En cours ».
    await screen.findByRole("button", { name: "En cours", current: "page" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });
});
