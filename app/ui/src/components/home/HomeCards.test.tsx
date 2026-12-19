import { act, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, samplePatchChanges, sampleRotation } from "../../fixtures";
import { fakeBridge } from "../../testing";
import { useServerCard } from "./useServerCard";
import PatchChangesCard from "./PatchChangesCard";
import RotationCard from "./RotationCard";

const wrap = (bridge: ReturnType<typeof fakeBridge>, ui: React.ReactNode) =>
  render(<BridgeContext.Provider value={bridge}>{ui}</BridgeContext.Provider>);
const b = () => fakeBridge(null);

describe("carte changements du patch", () => {
  it("résumé repliable, noms du catalogue, stats avec flèche et mot", async () => {
    wrap(b(), <PatchChangesCard catalog={sampleCatalog()} />);
    const card = await screen.findByRole("region", { name: "Ce qui a changé au patch 26.10" });
    expect(within(card).getByText("2 champions et 2 objets modifiés")).toBeInTheDocument();
    expect(within(card).getByText("Armure")).toBeInTheDocument();
    // Baisse : mot lisible, jamais seulement une couleur.
    expect(within(card).getAllByText("en baisse").length).toBeGreaterThan(0);
    expect(within(card).getAllByText("en hausse").length).toBeGreaterThan(0);
    // Stat inconnue : la clé brute plutôt que rien.
    expect(within(card).getByText("mystere")).toBeInTheDocument();
    expect(within(card).getByText("Nouvel objet")).toBeInTheDocument();
    expect(within(card).getByText(/nouveau/)).toBeInTheDocument();
    expect(within(card).getByText(/^Or : 3\s600 → 3\s500$/)).toBeInTheDocument();
  });

  it("aucun changement, ou pas de patch précédent : message calme", async () => {
    const e = b();
    e.getPatchChanges.mockResolvedValue(samplePatchChanges({ champions: [], items: [] }));
    const { unmount } = wrap(e, <PatchChangesCard catalog={null} />);
    expect(await screen.findByText(/Aucun changement détecté/)).toBeInTheDocument();
    unmount();
    const f = b();
    f.getPatchChanges.mockResolvedValue(samplePatchChanges({ previousPatch: null }));
    wrap(f, <PatchChangesCard catalog={null} />);
    expect(await screen.findByText(/Pas de patch précédent connu/)).toBeInTheDocument();
  });

  it("erreur : alerte et réessai ; ancien serveur (not_found) : carte absente", async () => {
    const e = b();
    e.getPatchChanges.mockRejectedValueOnce("unreachable");
    wrap(e, <PatchChangesCard catalog={null} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("indisponibles");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText(/2 champions/)).toBeInTheDocument();
  });

  it("ancien serveur : rien du tout", async () => {
    const e = b();
    e.getPatchChanges.mockRejectedValue("not_found");
    const { container } = wrap(e, <PatchChangesCard catalog={null} />);
    await vi.waitFor(() => expect(e.getPatchChanges).toHaveBeenCalled());
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe("sens des changements", () => {
  it("hausse = flèche haute + « en hausse », baisse = flèche basse + « en baisse » ; stat inchangée omise", async () => {
    const e = b();
    e.getPatchChanges.mockResolvedValue(
      samplePatchChanges({
        champions: [
          {
            championId: 103,
            name: "Ahri",
            stats: [
              { stat: "armor", before: 18, after: 20 },
              { stat: "hp", before: 590, after: 570 },
              { stat: "mp", before: 400, after: 400 },
            ],
          },
        ],
        items: [],
      }),
    );
    wrap(e, <PatchChangesCard catalog={sampleCatalog()} />);
    await screen.findByRole("region", { name: /Ce qui a changé/ });
    const row = (label: string) => screen.getByText(label).closest("li")!;
    expect(row("Armure")).toHaveTextContent("\u25b2");
    expect(within(row("Armure")).getByText("en hausse")).toBeInTheDocument();
    expect(row("Points de vie")).toHaveTextContent("\u25bc");
    expect(within(row("Points de vie")).getByText("en baisse")).toBeInTheDocument();
    expect(screen.queryByText("Mana")).not.toBeInTheDocument();
  });
});

describe("useServerCard", () => {
  it("ignore la réponse d'un chargement remplacé par un réessai", async () => {
    const resolvers: ((v: string) => void)[] = [];
    const load = () => new Promise<string>((r) => resolvers.push(r));
    const { result } = renderHook(() => useServerCard(load));
    act(() => result.current.retry());
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    await act(async () => resolvers[1]!("récent"));
    await act(async () => resolvers[0]!("ancien"));
    expect(result.current.state).toEqual({ status: "ready", data: "récent" });
  });
});

describe("carte rotation", () => {
  it("portraits et noms, nouveaux joueurs séparés, lien vers la tier list", async () => {
    const nav = vi.fn();
    wrap(b(), <RotationCard catalog={sampleCatalog()} onNavigate={nav} />);
    const card = await screen.findByRole("region", { name: "Rotation gratuite" });
    expect(within(card).getByRole("list", { name: "Champions gratuits cette semaine" }).children).toHaveLength(3);
    expect(within(card).getByRole("list", { name: /nouveaux joueurs \(jusqu'au niveau 10\)/ }).children).toHaveLength(2);
    expect(card.querySelectorAll("img").length).toBe(5);
    await userEvent.click(within(card).getByRole("button", { name: "Ouvrir la tier list" }));
    expect(nav).toHaveBeenCalledWith("tierlist");
  });

  it("rotation vide, erreur avec réessai, ancien serveur", async () => {
    const e = b();
    e.getRotation.mockResolvedValue(sampleRotation({ freeChampionIds: [], freeChampionIdsForNewPlayers: [] }));
    const { unmount } = wrap(e, <RotationCard catalog={null} onNavigate={() => {}} />);
    expect(await screen.findByText(/Aucune rotation connue/)).toBeInTheDocument();
    unmount();
    const f = b();
    f.getRotation.mockRejectedValueOnce("server");
    const { unmount: u2 } = wrap(f, <RotationCard catalog={null} onNavigate={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Rotation indisponible");
    await userEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("list", { name: "Champions gratuits cette semaine" })).toBeInTheDocument();
    u2();
    const g = b();
    g.getRotation.mockRejectedValue("not_found");
    const { container } = wrap(g, <RotationCard catalog={null} onNavigate={() => {}} />);
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
