import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState, ladderEntry, sampleLadder } from "./fixtures";
import { fakeBridge } from "./testing";
import type { Tab } from "./tabs";

const idle = () => sampleState({ lcu: "connected", selection: null, stats: null, phase: "idle" });

function setup(initialTab: Tab = "home") {
  const bridge = fakeBridge(idle());
  const user = userEvent.setup();
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab={initialTab} />
    </BridgeContext.Provider>,
  );
  return { bridge, user };
}

const palette = () => screen.queryByRole("dialog", { name: "Recherche" });
const box = () => screen.getByRole("combobox", { name: "Recherche un joueur ou un champion" });
const list = () => within(screen.getByRole("listbox", { name: "Résultats" }));
const options = () => list().queryAllByRole("option").map((o) => o.textContent);
const tabShown = (name: string) =>
  expect(screen.getByRole("button", { name, current: "page" })).toBeInTheDocument();
const nav = (name: string) => screen.getByRole("button", { name });

beforeEach(() => localStorage.clear());

describe("ouverture de la recherche", () => {
  it("opens with Ctrl+K, focuses the field and closes with Escape, restoring focus", async () => {
    const { user } = setup("tierlist");
    const opener = screen.getByRole("button", { name: /Recherche un joueur, un champion/ });
    opener.focus();
    await waitFor(() => expect(palette()).toBeNull());
    await user.keyboard("{Control>}k{/Control}");
    expect(palette()).toBeInTheDocument();
    expect(box()).toHaveFocus();
    // Tab fait le tour de la fenêtre (champ, puces) sans en sortir.
    await user.tab();
    expect(palette()).toContainElement(document.activeElement as HTMLElement);
    await user.tab({ shift: true });
    expect(box()).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(palette()).toBeNull());
    expect(opener).toHaveFocus();
  });

  it("also opens with Cmd+K and from the field at the top", async () => {
    const { user } = setup();
    await user.keyboard("{Meta>}k{/Meta}");
    expect(palette()).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Recherche un joueur, un champion/ }));
    expect(box()).toHaveFocus();
  });

  it("keeps the focus in the field when clicking elsewhere in the dialog, closes on the veil", async () => {
    const { user } = setup();
    await user.keyboard("{Control>}k{/Control}");
    await user.click(within(palette()!).getByRole("status"));
    expect(box()).toHaveFocus();
    await user.click(palette()!.parentElement!);
    await waitFor(() => expect(palette()).toBeNull());
  });

  it("does nothing on a plain k", async () => {
    const { user } = setup();
    await user.keyboard("k");
    await waitFor(() => expect(palette()).toBeNull());
  });
});

describe("champions", () => {
  it("opens the champion page with Enter, without any player request", async () => {
    const { bridge, user } = setup();
    await waitFor(() => expect(bridge.getProfile).toHaveBeenCalled());
    bridge.getProfile.mockClear();
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("ahr");
    expect(await list().findByRole("option", { name: /Ahri/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(palette()).toBeNull());
    expect(await screen.findByRole("main", { name: "Ahri" })).toBeInTheDocument();
    expect(bridge.getProfile).not.toHaveBeenCalled();
  });

  it("moves the selection with the arrows and announces it to the field", async () => {
    const { user } = setup();
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("a");
    await waitFor(() => expect(options().length).toBeGreaterThan(1));
    const all = list().getAllByRole("option");
    expect(box()).toHaveAttribute("aria-activedescendant", all[0]!.id);
    await user.keyboard("{ArrowDown}");
    expect(all[1]).toHaveAttribute("aria-selected", "true");
    expect(box()).toHaveAttribute("aria-activedescendant", all[1]!.id);
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(all[all.length - 1]).toHaveAttribute("aria-selected", "true");
  });

  it("says when nothing matches", async () => {
    const { user } = setup();
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("zzzz");
    expect(within(palette()!).getByRole("status")).toHaveTextContent("Rien trouvé");
    await user.keyboard("{Enter}");
    expect(palette()).toBeInTheDocument();
  });
});

describe("joueurs", () => {
  it("never requests while typing, one request on Enter, then lists the player as recent", async () => {
    const { bridge, user } = setup("tierlist");
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Copain#EUW");
    // La carte du compte lit déjà mon rang : on ne compte que le joueur saisi.
    const asked = () => bridge.getProfile.mock.calls.filter(([g]) => g === "Copain" || g === "Cop").length;
    expect(asked()).toBe(0);
    expect(options()).toHaveLength(1);
    await user.keyboard("{Enter}");
    await waitFor(() => screen.getByRole("heading", { level: 1, name: "Profil" }));
    await waitFor(() => expect(asked()).toBe(1));
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => expect(list().getByRole("option", { name: /Copain#EUW/ })).toBeInTheDocument());
  });

  it("does not keep a Riot ID the server did not find", async () => {
    const { bridge, user } = setup("tierlist");
    bridge.getProfile.mockImplementation(() => Promise.reject("not_found"));
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Fantome#EUW{Enter}");
    await screen.findByRole("alert");
    await user.keyboard("{Control>}k{/Control}");
    expect(options()).toEqual([]);
  });
});

describe("catégories", () => {
  it("puces avec compteurs après saisie, sections titrées, filtre au clic et au clavier", async () => {
    const { bridge, user } = setup("tierlist");
    bridge.getLeaderboard.mockResolvedValue(sampleLadder({ podium: [ladderEntry(1, { gameName: "Ahrimane" })], entries: [] }));
    await user.keyboard("{Control>}k{/Control}");
    const chips = within(palette()!).getByRole("group", { name: "Catégorie" });
    expect(within(chips).getByRole("button", { name: "Tout" })).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("ahr");
    expect(await list().findByRole("group", { name: "Classés solo/duo" })).toHaveTextContent("Ahrimane#EUW");
    expect(list().getByRole("group", { name: "Champions" })).toHaveTextContent("Build");
    await user.click(within(chips).getByRole("button", { name: /Classés 1/ }));
    expect(options()).toHaveLength(1);
    expect(box()).toHaveFocus();
    within(chips).getByRole("button", { name: /Champions 1/ }).focus();
    await user.keyboard("{Enter}");
    expect(palette()).toBeInTheDocument();
    expect(options()).toHaveLength(1);
    expect(list().queryByRole("group", { name: "Classés solo/duo" })).toBeNull();
  });

  it("le texte est conservé à la réouverture, la croix l'efface", async () => {
    const { user } = setup("tierlist");
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("ahr{Escape}");
    await user.keyboard("{Control>}k{/Control}");
    expect(box()).toHaveValue("ahr");
    await user.click(within(palette()!).getByRole("button", { name: "Effacer la recherche" }));
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
  });
});

describe("précédent, suivant, recharger", () => {
  it("walks the internal history, players and champions included", async () => {
    const { user } = setup();
    expect(nav("Écran précédent")).toHaveAttribute("aria-disabled", "true");
    expect(nav("Écran suivant")).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("ahr{Enter}");
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("Copain#EUW{Enter}");
    expect(await screen.findByRole("heading", { name: /Copain/ })).toBeInTheDocument();

    await user.click(nav("Écran précédent"));
    expect(await screen.findByRole("main", { name: "Ahri" })).toBeInTheDocument();
    await user.click(nav("Écran précédent"));
    tabShown("Accueil");
    expect(nav("Écran précédent")).toHaveAttribute("aria-disabled", "true");
    await user.click(nav("Écran suivant"));
    await user.click(nav("Écran suivant"));
    screen.getByRole("heading", { level: 1, name: "Profil" });
    expect(await screen.findByRole("heading", { name: /Copain/ })).toBeInTheDocument();
    expect(nav("Écran suivant")).toHaveAttribute("aria-disabled", "true");
    // Alt+flèches, comme dans un navigateur ; sans effet au bout de l'historique.
    await user.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(await screen.findByRole("main", { name: "Ahri" })).toBeInTheDocument();
    await user.keyboard("{Alt>}{ArrowRight}{ArrowRight}{/Alt}");
    expect(await screen.findByRole("heading", { name: /Copain/ })).toBeInTheDocument();
  });

  it("records a double step (search then open) as a single entry", async () => {
    const { user } = setup("ladder");
    const [name] = await screen.findAllByRole("button", { name: /^Ouvrir le profil de/ });
    await user.click(name!);
    screen.getByRole("heading", { level: 1, name: "Profil" });
    await user.click(nav("Écran précédent"));
    tabShown("Classements");
    expect(nav("Écran précédent")).toHaveAttribute("aria-disabled", "true");
  });

  it("reloads the current screen", async () => {
    const { bridge, user } = setup("tierlist");
    await waitFor(() => expect(bridge.getTierlist).toHaveBeenCalledTimes(1));
    await user.click(nav("Recharger l'écran"));
    await waitFor(() => expect(bridge.getTierlist).toHaveBeenCalledTimes(2));
  });

  it("reloads the player profile on a player screen", async () => {
    const { bridge, user } = setup();
    await waitFor(() => expect(bridge.getProfile).toHaveBeenCalled());
    await act(async () => {});
    bridge.getProfile.mockClear();
    await user.click(nav("Recharger l'écran"));
    await waitFor(() => expect(bridge.getProfile).toHaveBeenCalledTimes(1));
  });
});

describe("recherche : amis suivis", () => {
  it("Ctrl+K les propose", async () => {
    const { bridge, user } = setup("selection");
    bridge.listFriends.mockResolvedValue([
      { puuid: "puuid-Mira", riotId: { gameName: "Mira", tagLine: "EUW" }, profileIconId: 1, addedAtMs: 0 },
    ]);
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("option", { name: /Mira#EUW.*Ami/ })).toBeInTheDocument();
  });
});

describe("recherches récentes", () => {
  it("les liste à l'ouverture et les efface sur demande", async () => {
    localStorage.setItem("hpl.recentPlayers", JSON.stringify([{ gameName: "Copain", tagLine: "EUW" }]));
    const { user } = setup("tierlist");
    await user.keyboard("{Control>}k{/Control}");
    expect(list().getByRole("option", { name: /Copain#EUW/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Effacer les recherches récentes" }));
    expect(list().queryByRole("option", { name: /Copain#EUW/ })).toBeNull();
    expect(localStorage.getItem("hpl.recentPlayers")).toBeNull();
    expect(screen.queryByRole("button", { name: "Effacer les recherches récentes" })).toBeNull();
    expect(box()).toHaveFocus();
  });
});
