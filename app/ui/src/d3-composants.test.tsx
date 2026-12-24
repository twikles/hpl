import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "./bridge";
import ChampionPicker from "./components/matchups/ChampionPicker";
import { deltaPoints } from "./components/home/format";
import LpChart from "./components/profile/LpChart";
import MatchRow from "./components/profile/MatchRow";
import MatchDetail from "./components/match/MatchDetail";
import ProfileHistory from "./components/profile/ProfileHistory";
import TileGrid from "./components/profile/Tiles";
import DuoTab from "./components/tierlist/DuoTab";
import { ME_PUUID, sampleCatalog, sampleDuo, sampleHistory, sampleLp, sampleState, withScores } from "./fixtures";
import { fakeBridge } from "./testing";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const text = (s: string) => s.replace(/\s/g, " ");

describe("écarts en points", () => {
  it("vrai signe moins et toujours une décimale", () => {
    expect(text(deltaPoints(-0.005))).toBe("\u22120,5 pt");
    expect(text(deltaPoints(-0.01))).toBe("\u22121,0 pt");
    expect(text(deltaPoints(0.012))).toBe("+1,2 pt");
    expect(text(deltaPoints(0))).toBe("0,0 pt");
    expect(deltaPoints(null)).toBe("\u2014");
  });
});

describe("duo : la couleur suit le signe", () => {
  it("synergie négative marquée « down », la position ne compte pas", async () => {
    const bridge = fakeBridge(sampleState({ phase: "idle" }));
    const base = sampleDuo().pairs[0]!;
    bridge.getDuo.mockResolvedValue(
      sampleDuo({
        pairs: [
          { ...base, first: 1, synergy: 0.02 },
          { ...base, first: 2, synergy: -0.02 },
          { ...base, first: 3, synergy: -0.0001 },
          // S'écrit « −0,1 pt » : la couleur suit ce qui est écrit.
          { ...base, first: 4, synergy: -0.0005 },
        ],
      }),
    );
    const { container } = render(
      <BridgeContext.Provider value={bridge}>
        <DuoTab tier="DIAMOND" max={null} patch={null} catalog={sampleCatalog()} onChampion={() => {}} />
      </BridgeContext.Provider>,
    );
    await screen.findByRole("table");
    const cells = [...container.querySelectorAll(".duo-syn")];
    expect(cells.map((c) => c.classList.contains("down"))).toEqual([false, true, false, true]);
    expect(cells.some((c) => c.classList.contains("top"))).toBe(false);
  });
});

describe("partie annulée", () => {
  it("ni note ni CS par minute", () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    const m = { ...h.matches[0]!, durationS: 200, remake: true };
    const { container } = render(
      <ul>
        <MatchRow match={m} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} onOpen={() => {}} scores={h.scores[0]!.players} />
      </ul>,
    );
    expect(container.querySelector(".match")).toHaveClass("remake");
    expect(screen.queryByText(/Note \d+ sur 100/)).toBeNull();
    expect(screen.queryByText("MVP")).toBeNull();
    expect(container.querySelector(".m-cs")!.textContent).toMatch(/^\d+ CS$/);
  });
});

describe("choix du champion", () => {
  it("pas d'info-bulle qui répète le nom affiché", () => {
    render(<ChampionPicker title="Choisir" catalog={sampleCatalog()} exclude={null} onPick={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Ahri" })).not.toHaveAttribute("data-tip");
  });
});

describe("courbe de LP à la largeur réelle", () => {
  function measure(width: number) {
    let notify = () => {};
    let current = width;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          notify = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => current);
    return (next: number) => act(() => ((current = next), notify()));
  }
  const box = (c: HTMLElement) => c.querySelector("svg")!.getAttribute("viewBox");

  it("le repère SVG suit la largeur, le texte n'est donc pas réduit", () => {
    const resize = measure(400);
    const { container } = render(<LpChart points={sampleLp().points} />);
    expect(box(container)).toBe("0 0 400 150");
    resize(640);
    expect(box(container)).toBe("0 0 640 194");
    resize(1200);
    expect(box(container)).toBe("0 0 1200 230");
  });

  it("sans mesure, garde le repère de base", () => {
    const { container } = render(<LpChart points={sampleLp().points} />);
    expect(box(container)).toBe("0 0 760 230");
  });
});

describe("tuiles : un écart qui s'écrit zéro n'a pas de signe", () => {
  it.each(["csMin", "visionMin", "kda", "goldMin"] as const)("%s", (id) => {
    for (const delta of [-0.001, 0.001]) {
      const { container, unmount } = render(<TileGrid tiles={[{ id, value: 1, delta, priorCount: 20, series: [1, 1, 1] }]} />);
      const shown = [...container.querySelectorAll(".dtile-delta")].map((e) => e.firstChild!.textContent);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toMatch(/^0([.,]0+)?$/);
      unmount();
    }
  });
});

describe("partie annulée, liste du profil et détail", () => {
  const remake = () => {
    const h = withScores(sampleHistory(0, ME_PUUID));
    return { match: { ...h.matches[0]!, durationS: 200, remake: true }, scores: h.scores };
  };

  it("liste du profil : ni note, ni badge, ni CS par minute", () => {
    const { match, scores } = remake();
    const badged = scores.map((s) => ({ ...s, players: s.players.map((p) => (p.puuid === ME_PUUID ? { ...p, badge: "mvp" as const } : p)) }));
    const { container } = render(
      <ProfileHistory matches={[match]} loaded={1} scores={badged} puuid={ME_PUUID} catalog={sampleCatalog()} points={null} lpGames={undefined} loading={false} error="" hasMore={false} onMore={() => {}} onRetry={() => {}} onOpen={() => {}} />,
    );
    expect(container.querySelector(".pmatch-cs")!.textContent).toMatch(/^\d+ CS$/);
    expect(container.querySelector(".pmatch-score")!.textContent).toBe("");
  });

  it("détail : ni CS par minute ni note", () => {
    const { match, scores } = remake();
    const { container } = render(
      <BridgeContext.Provider value={fakeBridge(null)}>
        <MatchDetail open={{ match, puuid: ME_PUUID, scores: scores[0]!.players }} catalog={sampleCatalog()} rank={null} lp={null} tier={null} onBack={() => {}} onPlayer={() => {}} />
      </BridgeContext.Provider>,
    );
    expect(container.textContent).not.toMatch(/par minute/);
    expect(container.querySelector(".gd-verdict")!.textContent).toBe("Annulée");
  });
});
