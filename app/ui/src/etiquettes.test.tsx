import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import PlayerRead, { sentences } from "./components/live/PlayerRead";
import { sampleLiveGame, sampleLiveTags, sampleLoadingScreen, sampleState } from "./fixtures";
import Loading from "./loading/Loading";
import { REFRESH_MS } from "./screens/Live";
import { fakeBridge } from "./testing";

afterEach(() => vi.useRealTimers());

const first = sampleLiveTags().players[0]!;

describe("Lecture d'un joueur", () => {
  it("compose au plus deux phrases à partir des étiquettes", () => {
    const text = sentences(first.tags, "Garen").map((s) => s.map((part) => part.text).join(""));
    expect(text).toEqual(["Chez lui sur Garen et en feu depuis 4 parties.", "Dans le noir : voit peu la carte."]);
    expect(sentences([], "Garen")).toEqual([]);
  });

  it("donne le chiffre de chaque mot clé au survol et au clavier", () => {
    render(<PlayerRead read={first} champion="Garen" />);
    const word = screen.getByText("Chez lui");
    expect(word.tabIndex).toBe(0);
    expect(word).toHaveAccessibleDescription("12 des 20 dernières parties classées sur Garen");
    expect(screen.getByText("en feu")).toHaveAccessibleDescription("4 victoires de suite (20 parties regardées)");
    expect(screen.getByText("Dans le noir")).toHaveAccessibleDescription("0,3 de score de vision par minute sur 19 parties");
  });

  it("montre la forme des dix dernières parties et le taux avec son effectif", () => {
    render(<PlayerRead read={first} champion="Garen" />);
    expect(screen.getByRole("img", { name: "10 dernières parties : 7 victoires" })).toBeInTheDocument();
    expect(screen.getByText("60 % sur 20 parties")).toBeInTheDocument();
  });

  it("ne donne pas de taux sous 5 parties et ignore une étiquette inconnue", () => {
    const read = { ...sampleLiveTags().players[2]!, tags: [{ kind: "nouvelle" as never, value: 1, games: 9 }] };
    render(<PlayerRead read={read} champion="Ashe" />);
    expect(screen.getByText("3 parties")).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });
});

const live = async (bridge: ReturnType<typeof fakeBridge>) => {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "En cours" }));
  await screen.findByText("Joueur0#EUW");
};
const inGame = () => {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  bridge.getLiveGame.mockResolvedValue(sampleLiveGame());
  return bridge;
};
const row = (name: string) => screen.getByText(name).closest("li")!;

describe("Étiquettes en cours de partie", () => {
  it("les place sous le joueur, jamais sous un joueur masqué ou un bot", async () => {
    const bridge = inGame();
    const tags = sampleLiveTags();
    // Même un serveur qui se tromperait ne doit rien afficher sur un masqué.
    tags.players.push({ ...tags.players[0]!, puuid: "puuid-live9" }, { ...tags.players[0]!, puuid: "puuid-live8" });
    bridge.getLiveTags.mockResolvedValue(tags);
    await live(bridge);
    expect(await within(row("Joueur1#EUW")).findByText("Tilt ?")).toBeInTheDocument();
    expect(within(row("Joueur1#EUW")).getByText("touriste")).toBeInTheDocument();
    expect(screen.getAllByText("en feu")).toHaveLength(1);
  });

  it("se passe d'un serveur trop ancien et garde les étiquettes si une relecture échoue", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = inGame();
    bridge.getLiveTags.mockResolvedValue(sampleLiveTags());
    await live(bridge);
    await screen.findByText("Tilt ?");
    bridge.getLiveTags.mockRejectedValue("not_found");
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_MS + 100));
    expect(screen.getByText("Tilt ?")).toBeInTheDocument();
  });

  it("les redemande pendant le chargement tant que des historiques se remplissent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = fakeBridge(sampleState());
    bridge.getLoadingScreen.mockResolvedValue(sampleLoadingScreen());
    const players = sampleLoadingScreen().players.filter((p) => !p.hidden);
    const one = { ...first, puuid: players[0]!.puuid };
    const { gameId } = sampleLoadingScreen();
    bridge.getLiveTags.mockResolvedValueOnce({ gameId, partial: true, players: [] });
    bridge.getLiveTags.mockResolvedValue({ gameId, partial: false, players: [one] });
    render(<Loading bridge={bridge} />);
    await screen.findByText("Joueur 1");
    expect(screen.queryByText("Chez lui")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(25_000));
    expect(screen.getByText("Chez lui")).toBeInTheDocument();
    const calls = bridge.getLiveTags.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(bridge.getLiveTags.mock.calls.length).toBe(calls);
  });
});
