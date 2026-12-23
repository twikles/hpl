import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleHistory } from "../../fixtures";
import PingCard from "./PingCard";

const matches = sampleHistory(0, ME_PUUID).matches;
const withPings = (pings: number[][]) =>
  pings.map((p, i) => ({
    ...matches[i]!,
    remake: false,
    participants: matches[i]!.participants.map((x) => (x.puuid === ME_PUUID ? { ...x, extras: { ...x.extras!, pings: p } } : x)),
  }));

describe("pings moyens par type (J4-05)", () => {
  it("moyenne sur les parties qui les portent, et le dit", () => {
    const games = withPings([
      [2, 0, 1, 0, 0, 0, 0, 0],
      [1, 0, 0, 0, 0, 0, 0, 3],
    ]);
    const old = { ...games[0]!, matchId: "old", participants: games[0]!.participants.map((x) => ({ ...x, extras: null })) };
    render(<PingCard matches={[...games, old]} puuid={ME_PUUID} />);
    const card = screen.getByRole("region", { name: "Pings moyens par partie" });
    expect(card).toHaveTextContent("Sur 2 parties chargées");
    const rows = within(card).getAllByRole("listitem").map((r) => r.textContent);
    expect(rows).toHaveLength(8);
    expect(rows[0]).toBe("Attaque1,5");
    expect(rows[2]).toBe("Ennemi disparu0,5");
    expect(rows[7]).toBe("Poussée1,5");
  });

  it("aucune partie ne les porte : rien du tout", () => {
    const old = matches.map((m) => ({ ...m, participants: m.participants.map((x) => ({ ...x, extras: null })) }));
    const { container } = render(<PingCard matches={old} puuid={ME_PUUID} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("les parties annulées ne comptent pas", () => {
    const games = withPings([[4, 0, 0, 0, 0, 0, 0, 0]]);
    render(<PingCard matches={[...games, { ...games[0]!, matchId: "r", remake: true }]} puuid={ME_PUUID} />);
    expect(screen.getByRole("region")).toHaveTextContent("Sur 1 partie chargée");
  });
});
