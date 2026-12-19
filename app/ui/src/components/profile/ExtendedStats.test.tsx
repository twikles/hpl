import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ME_PUUID, sampleCatalog, sampleMatch } from "../../fixtures";
import type { MatchParticipant } from "../../generated/MatchParticipant";
import ExtendedStats, { hasExtended } from "./ExtendedStats";
import MatchRow from "./MatchRow";

const me = (): MatchParticipant => sampleMatch(0).participants.find((p) => p.puuid === ME_PUUID)!;

/** Ancien corps de partie : tous les champs étendus à leur valeur par défaut. */
const legacy = (p: MatchParticipant): MatchParticipant => ({
  ...p,
  visionScore: 0,
  wardsPlaced: 0,
  wardsKilled: 0,
  controlWardsPlaced: 0,
  damageTaken: 0,
  damageMitigated: 0,
  healing: 0,
  healsOnAllies: 0,
  objectiveDamage: 0,
  turretDamage: 0,
  turretsDestroyed: 0,
  inhibitorsDestroyed: 0,
  dragons: 0,
  barons: 0,
  doubleKills: 0,
  tripleKills: 0,
  quadraKills: 0,
  pentaKills: 0,
  largestMultiKill: 0,
  firstBlood: false,
  firstBloodAssist: false,
  firstTower: false,
  primaryStyle: 0,
  perks: [],
  statShards: [],
});

describe("stats étendues", () => {
  it("affiche vision, encaissement, objectifs, combat et runes complètes", () => {
    const p = { ...me(), visionScore: 42, damageTaken: 21500, pentaKills: 1, firstBlood: true, dragons: 2 };
    render(<ExtendedStats player={p} catalog={sampleCatalog()} />);
    const group = screen.getByRole("group", { name: "Stats étendues" });
    expect(within(group).getByText("Score de vision").nextSibling).toHaveTextContent("42");
    expect(within(group).getByText("Dégâts subis").nextSibling).toHaveTextContent("21,5 k");
    expect(within(group).getByText("Pentakills").nextSibling).toHaveTextContent("1");
    expect(within(group).getByText("Premier sang").nextSibling).toHaveTextContent("Oui");
    expect(within(group).getByText("Dragons").nextSibling).toHaveTextContent("2");
    expect(within(group).getByText("Fragments")).toBeInTheDocument();
  });

  it("un ancien corps de partie affiche des tirets, jamais 0", () => {
    const old = legacy(me());
    expect(hasExtended(old)).toBe(false);
    render(<ExtendedStats player={old} catalog={sampleCatalog()} />);
    const group = screen.getByRole("group", { name: "Stats étendues" });
    expect(within(group).getByText("Score de vision").nextSibling).toHaveTextContent("—");
    expect(within(group).getByText("Premier sang").nextSibling).toHaveTextContent("—");
    expect(within(group).queryByText("Oui")).toBeNull();
    expect(group.textContent).not.toMatch(/(^|\D)0(\D|$)/);
  });

  it("un corps récent dont tout vaut 0 sauf les runes affiche des valeurs, pas des tirets", () => {
    const p = { ...legacy(me()), perks: [8112, 8126, 8138, 8135, 8226, 8210], primaryStyle: 0 };
    expect(hasExtended(p)).toBe(true);
    render(<ExtendedStats player={p} catalog={sampleCatalog()} />);
    expect(screen.getByText("Score de vision").nextSibling).toHaveTextContent("0");
    expect(screen.getByText("Score de vision").nextSibling).not.toHaveTextContent("—");
    expect(screen.getByText("Premier sang").nextSibling).toHaveTextContent("Non");
  });

  it("un vrai zéro reste un zéro quand le corps contient les champs", () => {
    const p = { ...me(), pentaKills: 0, firstBlood: false };
    render(<ExtendedStats player={p} catalog={sampleCatalog()} />);
    expect(screen.getByText("Pentakills").nextSibling).toHaveTextContent("0");
    expect(screen.getByText("Premier sang").nextSibling).toHaveTextContent("Non");
  });

  it("le détail d'une partie montre le joueur choisi", async () => {
    const m = sampleMatch(0);
    const target = m.participants.find((p) => p.puuid !== ME_PUUID)!;
    target.visionScore = 77;
    render(
      <ul>
        <MatchRow match={m} puuid={ME_PUUID} catalog={sampleCatalog()} index={0} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByRole("group", { name: "Stats étendues" })).toBeInTheDocument();
    const other = target;
    await userEvent.click(screen.getAllByRole("button", { name: other.gameName })[0]!);
    expect(screen.getAllByRole("button", { pressed: true })[0]).toHaveTextContent(other.gameName);
    expect(screen.getByText(`Stats de ${other.gameName}`)).toBeInTheDocument();
    expect(screen.getByText("Score de vision").nextSibling).toHaveTextContent("77");
  });
});
