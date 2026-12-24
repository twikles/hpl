import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCollection, sampleState } from "../fixtures";
import type { CollectionView } from "../generated/CollectionView";
import { fakeBridge, type FakeBridge, choose, optionsOf } from "../testing";

const idle = (lcu: "connected" | "disconnected" = "connected") =>
  sampleState({ lcu, phase: "idle", selection: null, stats: null, labels: null });
const mk = () => fakeBridge(idle());

async function open(bridge: FakeBridge = mk()) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Collection" }));
}
const ready = async (bridge?: FakeBridge) => {
  await open(bridge);
  await screen.findByRole("searchbox", { name: "Rechercher dans la collection" });
};

const cards = () => screen.queryAllByRole("listitem").filter((li) => li.classList.contains("col-card"));
const names = () => cards().map((li) => li.querySelector("strong")!.textContent);
const card = (name: string) => cards().find((li) => li.querySelector("strong")!.textContent === name)!;
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const tick = (name: RegExp) => userEvent.click(screen.getByRole("checkbox", { name }));
const pick = (label: string, value: string) => Promise.resolve(choose(screen.getByRole("combobox", { name: label }), value));
const options = (label: string) =>
  optionsOf(screen.getByRole("combobox", { name: label })).map((o) => o.textContent);
const headings = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const search = () => screen.getByRole("searchbox");

/** Beaucoup de skins sans date ni prix, pour le chargement progressif. */
const many = (n: number) =>
  sampleCollection({
    skins: Array.from({ length: n }, (_, i) => ({
      id: 103001 + i,
      championId: 103,
      name: `Skin ${String(i + 1).padStart(3, "0")}`,
      owned: i % 2 === 0,
      rarity: null,
      line: null,
      legacy: null,
      priceRp: null,
      worlds: false,
      acquiredAtMs: null,
    })),
  });
const withCollection = (collection = many(3), issue: CollectionView["issue"] = null) => {
  const bridge = mk();
  bridge.getCollection.mockResolvedValue({ collection, issue });
  return bridge;
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Collection : en-tête et bandeau", () => {
  it("s'ouvre sur les skins, avec la bascule Skins / Champions", async () => {
    await ready();
    expect(screen.getByRole("heading", { level: 1, name: "Collection" })).toBeInTheDocument();
    const toggle = screen.getByRole("group", { name: "Contenu de la collection" });
    expect(within(toggle).getAllByRole("button").map((b) => b.textContent)).toEqual(["Skins", "Champions", "Wards"]);
    expect(within(toggle).getByRole("button", { name: "Skins" })).toHaveAttribute("aria-pressed", "true");
  });

  it("donne possédés / total, la complétion et la valeur au prix boutique", async () => {
    await ready();
    const banner = screen.getByRole("region", { name: "Progression" });
    const bar = within(banner).getByRole("progressbar", { name: "Skins possédés" });
    expect(bar).toHaveAttribute("value", "2");
    expect(bar).toHaveAttribute("max", "4");
    expect(banner).toHaveTextContent("2 / 4");
    expect(banner).toHaveTextContent(/50,0\s%\scomplété/);
    expect(banner).toHaveTextContent(/1\s350\sRP/);
    expect(banner).toHaveTextContent("Valeur au prix boutique");
    expect(banner).toHaveTextContent("1 sans prix");
    await press("Champions");
    expect(within(banner).getByRole("progressbar", { name: "Champions possédés" })).toHaveAttribute("max", "4");
    expect(banner).not.toHaveTextContent("RP");
  });

  it("sans prix boutique, aucune valeur n'est affichée", async () => {
    await ready(withCollection());
    expect(screen.getByRole("region", { name: "Progression" })).not.toHaveTextContent("RP");
  });
});

describe("Collection : cartes et sections", () => {
  it("range les skins par année d'acquisition, le plus récent d'abord", async () => {
    await ready();
    expect(headings()).toEqual(["Acquis en 2026", "Acquis en 2025", "Non possédés"]);
    expect(names()).toEqual(["Jinx givrée", "Ahri des prés", "Ahri d'argent", "Évelynn d'été"]);
    expect(screen.getByText("4 skins")).toBeInTheDocument();
  });

  it("dit le prix, « Obtenu » ou « Manquant » en toutes lettres, et nomme la rareté", async () => {
    await ready();
    expect(card("Jinx givrée")).toHaveTextContent("Obtenu");
    expect(card("Ahri des prés")).toHaveTextContent(/Possédé.*1\s350\sRP/);
    expect(card("Ahri d'argent")).toHaveTextContent(/Manquant.*1\s820\sRP/);
    expect(card("Ahri d'argent").querySelector("[data-tip='Légendaire']")).toHaveTextContent("Légendaire");
  });

  it("sans date du client : pas de sections ni d'option d'année, tri par nom", async () => {
    await ready(withCollection());
    expect(headings()).toEqual([]);
    expect(options("Grouper")).not.toContain("Année d'acquisition");
    expect(options("Trier")).not.toContain("Date d'acquisition");
    expect(names()).toEqual(["Skin 001", "Skin 002", "Skin 003"]);
  });

  it("groupe, trie, inverse le sens et change la taille", async () => {
    await ready();
    await pick("Grouper", "line");
    expect(headings()).toEqual(["Argent", "Hiver", "Prairies"]);
    await pick("Grouper", "none");
    await pick("Trier", "name");
    expect(names()).toEqual(["Ahri d'argent", "Ahri des prés", "Évelynn d'été", "Jinx givrée"]);
    await press("Ordre croissant");
    expect(names()[0]).toBe("Jinx givrée");
    expect(screen.getByRole("button", { name: "Ordre décroissant" })).toBeInTheDocument();
    await pick("Taille", "large");
    expect(document.querySelector(".col-results")).toHaveClass("large");
  });

  it("montre le visuel vertical, à la demande, puis le portrait et les initiales", async () => {
    await ready();
    const img = () => card("Ahri des prés").querySelector("img");
    await waitFor(() => expect(img()).toHaveAttribute("src", expect.stringContaining("/champion/loading/Ahri_1.jpg")));
    expect(img()).toHaveAttribute("loading", "lazy");
    fireEvent.error(img()!);
    expect(img()!.getAttribute("src")).toMatch(/\/img\/champion\/Ahri\.png$/);
    fireEvent.error(img()!);
    expect(img()).toBeNull();
    expect(card("Ahri des prés").querySelector(".col-noimg")).toHaveTextContent("A");
  });

  it("charge la suite à la demande, et repart du début quand un filtre change", async () => {
    await ready(withCollection(many(200)));
    expect(cards()).toHaveLength(60);
    await press("Afficher plus");
    expect(cards()).toHaveLength(120);
    await press("Possédés");
    expect(cards()).toHaveLength(60);
    await press("Afficher plus");
    expect(cards()).toHaveLength(100);
    expect(screen.queryByRole("button", { name: "Afficher plus" })).toBeNull();
    // Le bouton disparu ne renvoie pas le clavier au début de la page.
    expect(document.activeElement).toBe(screen.getByText("Tout est affiché."));
  });

  it("charge la suite toute seule quand la fin approche", async () => {
    let reach: () => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
          reach = () => cb([{ isIntersecting: true }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    await ready(withCollection(many(200)));
    act(() => reach());
    expect(cards()).toHaveLength(120);
  });
});

describe("Collection : filtres", () => {
  it("chaque valeur donne son compte possédés / total", async () => {
    await ready();
    expect(options("Champion")).toEqual(["Tous les champions", "Ahri (1/2)", "Évelynn (0/1)", "Jinx (1/1)"]);
    expect(options("Série")).toEqual(["Toutes les séries", "Argent (0/1)", "Hiver (1/1)", "Prairies (1/2)"]);
    const rarity = screen.getByRole("group", { name: "Rareté" });
    expect(within(rarity).getAllByRole("checkbox").map((c) => c.closest("label")!.textContent)).toEqual([
      "Standard1/1",
      "Épique1/2",
      "Légendaire0/1",
    ]);
    expect(screen.getByRole("checkbox", { name: /Worlds/ }).closest("label")).toHaveTextContent("1/2");
    const availability = screen.getByRole("group", { name: "Disponibilité" });
    expect(within(availability).getByRole("checkbox", { name: /Courant/ }).closest("label")).toHaveTextContent("2/3");
    expect(within(availability).getByRole("checkbox", { name: /Héritage/ }).closest("label")).toHaveTextContent("0/1");
  });

  it("les cases d'un même groupe s'additionnent, les groupes se croisent", async () => {
    await ready();
    await tick(/Épique/);
    await tick(/Standard/);
    expect(names().sort()).toEqual(["Ahri des prés", "Jinx givrée", "Évelynn d'été"].sort());
    await tick(/Worlds/);
    expect(names()).toEqual(["Jinx givrée"]);
    await tick(/Héritage/);
    expect(screen.getByText("Rien ne correspond à ces filtres.")).toBeInTheDocument();
  });

  it("compte les filtres actifs et les réinitialise tous", async () => {
    await ready();
    const count = () => screen.getByTestId("col-active").textContent;
    const reset = screen.getByRole("button", { name: "Réinitialiser" });
    expect(count()).toBe("0");
    expect(reset).toHaveAttribute("aria-disabled", "true");
    await press("Manquants");
    await pick("Champion", "103");
    await tick(/Légendaire/);
    await userEvent.type(search(), "ahri");
    expect(count()).toBe("4");
    expect(names()).toEqual(["Ahri d'argent"]);
    await userEvent.click(reset);
    expect(count()).toBe("0");
    expect(names()).toHaveLength(4);
    expect(search()).toHaveValue("");
  });

  it("cherche sans tenir compte des accents ni de la casse, par skin ou par champion", async () => {
    await ready();
    await userEvent.type(search(), "EVE");
    expect(names()).toEqual(["Évelynn d'été"]);
    await userEvent.clear(search());
    await userEvent.type(search(), "jinx");
    expect(names()).toEqual(["Jinx givrée"]);
  });

  it("n'affiche pas un filtre dont le client ne donne aucune valeur", async () => {
    await ready(withCollection());
    expect(screen.getByRole("combobox", { name: "Champion" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Série" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Rareté" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Disponibilité" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /Worlds/ })).toBeNull();
  });

  it("l'onglet Champions garde recherche, possession et poste seulement", async () => {
    await ready();
    await press("Champions");
    expect(screen.queryByRole("combobox", { name: "Champion" })).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(headings()).toEqual(["Acquis en 2024", "Date d'acquisition inconnue", "Non possédés"]);
    expect(names()).toEqual(["Ahri", "Jinx", "Évelynn", "Thresh"]);
    await press("Manquants");
    expect(names()).toEqual(["Évelynn", "Thresh"]);
  });

  it("filtre par poste d'après la tier list", async () => {
    const bridge = mk();
    await ready(bridge);
    await press("Champions");
    await press("Support");
    expect(names()).toEqual(["Ahri"]);
    expect(bridge.getTierlist).toHaveBeenCalledWith(null, null, null, null);
  });

  it("sans serveur de stats, le filtre de poste laisse la place à une note", async () => {
    const bridge = mk();
    bridge.getTierlist.mockRejectedValue("unreachable");
    await ready(bridge);
    expect(await screen.findByText(/Filtre par poste indisponible/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Support" })).toBeNull();
    expect(names()).toHaveLength(4);
  });
});

describe("Collection : états", () => {
  it("client fermé : montre la dernière collection lue, datée, et propose de relire", async () => {
    const bridge = fakeBridge(idle("disconnected"));
    bridge.getCollection.mockResolvedValue({ collection: sampleCollection(), issue: "clientClosed" });
    await ready(bridge);
    const note = screen.getByText(/Client League fermé/);
    expect(note).toHaveTextContent("Lavande#EUW");
    expect(note).toHaveTextContent("20 décembre 2026");
    const before = bridge.getCollection.mock.calls.length;
    await press("Actualiser");
    expect(bridge.getCollection.mock.calls.length).toBe(before + 1);
    expect(cards()).toHaveLength(4);
  });

  it("client fermé sans collection gardée : explique quoi faire", async () => {
    const bridge = fakeBridge(idle("disconnected"));
    bridge.getCollection.mockResolvedValue({ collection: null, issue: "clientClosed" });
    await open(bridge);
    expect(await screen.findByText(/Ouvre le client League/)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: "Rechercher dans la collection" })).toBeNull();
  });

  it("relit quand le client s'ouvre", async () => {
    const bridge = fakeBridge(idle("disconnected"));
    bridge.getCollection.mockResolvedValueOnce({ collection: null, issue: "clientClosed" });
    await open(bridge);
    await screen.findByText(/Ouvre le client League/);
    act(() => bridge.emit(idle("connected")));
    expect(await screen.findByRole("searchbox", { name: "Rechercher dans la collection" })).toBeInTheDocument();
  });

  it("lecture impossible ou commande en échec : message et nouvel essai", async () => {
    const bridge = mk();
    bridge.getCollection.mockResolvedValueOnce({ collection: null, issue: "readFailed" });
    await open(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("ne donne pas encore ta collection");
    bridge.getCollection.mockRejectedValueOnce("boom");
    await press("Réessayer");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("n'a pas pu être lue"));
    await press("Réessayer");
    expect(await screen.findByRole("searchbox", { name: "Rechercher dans la collection" })).toBeInTheDocument();
  });

  it("réessaie seul trois fois quand l'inventaire n'est pas prêt", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    bridge.getCollection.mockResolvedValue({ collection: null, issue: "readFailed" });
    await open(bridge);
    await screen.findByRole("alert");
    const first = bridge.getCollection.mock.calls.length;
    for (let i = 0; i < 6; i++) await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(bridge.getCollection.mock.calls.length).toBe(first + 3);
  });
});

describe("onglet Wards", () => {
  const tiles = () => within(screen.getByRole("list", { name: "Wards" })).getAllByRole("listitem");
  const openWards = async (bridge?: FakeBridge) => {
    await open(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Wards" }));
  };

  it("montre l'image de chaque ward, et l'icône quand le client n'en donne pas", async () => {
    await openWards();
    const [second, first, third] = tiles().map((li) => li.querySelector("img"));
    // Possédées d'abord, par nom : étoilée (sans image), défaut, puis hivernale (manquante).
    expect(first).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    expect(second).toBeNull();
    expect(third).not.toBeNull();
    expect(third!.closest("li")).toHaveClass("missing");
  });

  it("possédées sur total, grille, cadenas et état écrit pour les autres", async () => {
    await openWards();
    expect(screen.getByRole("status")).toHaveTextContent("2 / 3");
    expect(tiles().map((li) => li.querySelector("strong")!.textContent)).toEqual(["Balise étoilée", "Balise par défaut", "Balise hivernale"]);
    const locked = tiles()[2]!;
    expect(locked).toHaveClass("missing");
    expect(locked).toHaveTextContent("Non possédée");
    expect(tiles()[0]).not.toHaveClass("missing");
  });

  it("recherche sans accents et segment possédées / manquantes", async () => {
    await openWards();
    await userEvent.type(screen.getByRole("searchbox", { name: "Rechercher une ward" }), "etoil");
    expect(tiles()).toHaveLength(1);
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.click(screen.getByRole("button", { name: "Manquantes" }));
    expect(tiles().map((li) => li.querySelector("strong")!.textContent)).toEqual(["Balise hivernale"]);
    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(screen.getByText("Aucune ward ne correspond.")).toBeInTheDocument();
  });

  it("liste non lue : on le dit, sans afficher zéro", async () => {
    await openWards(withCollection(sampleCollection({ wards: null })));
    expect(screen.getByText(/n'a pas encore été lue/)).toBeInTheDocument();
    expect(screen.queryByText("0 / 0")).not.toBeInTheDocument();
  });
});
