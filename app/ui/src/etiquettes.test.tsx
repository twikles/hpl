import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { phrase } from "./components/live/phrase";
import PlayerCard from "./components/live/PlayerCard";
import { sampleLiveTags, sampleLoadingScreen, sampleState } from "./fixtures";
import Loading from "./loading/Loading";
import { fakeBridge } from "./testing";

afterEach(() => vi.useRealTimers());

const first = sampleLiveTags().players[0]!;
const card = (over: Partial<Parameters<typeof PlayerCard>[0]> = {}) =>
  render(
    <ul>
      <PlayerCard name="Nomade" champion="Garen" art={null} rank="Or II" me={false} read={first} {...over} />
    </ul>,
  );

describe("Carte d'un joueur", () => {
  it("une seule phrase, celle de l'étiquette la plus marquante ; rien sans étiquette", () => {
    expect(phrase(first.tags, "Garen", false)?.text).toBe("Chez lui sur ce champion.");
    expect(phrase(first.tags, "Garen", true)?.text).toBe("Chez toi sur ce champion.");
    expect(phrase([], "Garen", false)).toBeNull();
    expect(phrase([{ kind: "nouvelle" as never, value: 1, games: 9 }], "Garen", false)).toBeNull();
  });

  it("donne le chiffre de la phrase au survol et au clavier", () => {
    card();
    const said = screen.getByText("Chez lui sur ce champion.");
    expect(said.tabIndex).toBe(0);
    expect(said).toHaveAccessibleDescription("12 des 20 dernières parties classées sur Garen");
  });

  it("montre les dix dernières parties en losanges, avec leur texte", () => {
    card();
    expect(screen.getByRole("img", { name: "7 victoires sur 10 parties" }).children).toHaveLength(10);
  });

  it("sous 5 parties connues : ni losanges ni phrase inventée", () => {
    card({ read: { ...first, games: 3, form: [true, false, true], tags: [] } });
    expect(screen.queryByRole("img", { name: /victoires? sur/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
  });
});

describe("Étiquettes pendant le chargement", () => {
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
    await screen.findAllByText("Joueur 1");
    expect(screen.queryByText("Chez lui sur ce champion.")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(25_000));
    expect(screen.getByText("Chez lui sur ce champion.")).toBeInTheDocument();
    const calls = bridge.getLiveTags.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(bridge.getLiveTags.mock.calls.length).toBe(calls);
  });
});
