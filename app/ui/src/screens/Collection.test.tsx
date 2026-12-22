import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleCollection, sampleState } from "../fixtures";
import type { CollectionView } from "../generated/CollectionView";
import { fakeBridge, type FakeBridge } from "../testing";

const idle = (lcu: "connected" | "disconnected" = "connected") =>
  sampleState({ lcu, phase: "idle", selection: null, stats: null, labels: null });
const mk = () => fakeBridge(idle());

function mount(bridge: FakeBridge) {
  return render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
}

async function open(bridge: FakeBridge) {
  mount(bridge);
  await userEvent.click(await screen.findByRole("button", { name: "Collection" }));
}

const cards = () => screen.queryAllByRole("listitem").filter((li) => li.classList.contains("col-card"));
const names = () => cards().map((li) => li.querySelector("strong")!.textContent);
const toSkins = () => userEvent.click(screen.getByRole("tab", { name: /Skins/ }));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const search = () => screen.getByRole("searchbox");

/** Beaucoup de skins d'Ahri, pour la pagination. */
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
    })),
  });

afterEach(() => vi.useRealTimers());

describe("Collection", () => {
  it("s'ouvre depuis le menu avec les compteurs de progression", async () => {
    await open(mk());
    expect(await screen.findByRole("heading", { level: 1, name: "Collection" })).toBeInTheDocument();
    const champions = await screen.findByRole("progressbar", { name: "Champions possédés" });
    expect(champions).toHaveAttribute("value", "2");
    expect(champions).toHaveAttribute("max", "4");
    expect(screen.getByRole("progressbar", { name: "Skins possédés" })).toHaveAttribute("max", "4");
    expect(screen.getAllByText("2 / 4")).toHaveLength(2);
  });

  it("liste les champions par nom, et dit possédé ou manquant en toutes lettres", async () => {
    await open(mk());
    await screen.findByRole("tab", { name: /Champions/ });
    expect(screen.getByRole("tab", { name: /Champions/ })).toHaveAttribute("aria-selected", "true");
    expect(names()).toEqual(["Ahri", "Évelynn", "Jinx", "Thresh"]);
    expect(cards()[0]).toHaveTextContent("Possédé");
    expect(cards()[1]).toHaveTextContent("Manquant");
  });

  it("passe aux skins au clic et aux flèches", async () => {
    await open(mk());
    await screen.findByRole("tab", { name: /Skins/ });
    await toSkins();
    expect(names()).toEqual(["Ahri des prés", "Ahri d'argent", "Évelynn d'été", "Jinx givrée"]);
    expect(cards()[0]).toHaveTextContent("Épique");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName(/Skins/);
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: /Champions/ })).toHaveFocus();
    expect(screen.getByRole("tab", { name: /Champions/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /Skins/ })).toHaveAttribute("tabindex", "-1");
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: /Skins/ })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: /Champions/ })).toHaveFocus();
    // La grille n'a rien de focalisable : le panneau l'est, pour la faire défiler au clavier.
    expect(screen.getByRole("tabpanel")).toHaveAttribute("tabindex", "0");
  });

  it("filtre les possédés et les manquants", async () => {
    await open(mk());
    await screen.findByRole("tab", { name: /Champions/ });
    await press("Manquants");
    expect(names()).toEqual(["Évelynn", "Thresh"]);
    expect(screen.getByRole("button", { name: "Manquants" })).toHaveAttribute("aria-pressed", "true");
    await press("Possédés");
    expect(names()).toEqual(["Ahri", "Jinx"]);
  });

  it("cherche sans tenir compte des accents ni de la casse, par skin ou par champion", async () => {
    await open(mk());
    await screen.findByRole("tab", { name: /Champions/ });
    await userEvent.type(search(), "EVE");
    expect(names()).toEqual(["Évelynn"]);
    await toSkins();
    expect(names()).toEqual(["Évelynn d'été"]);
    await userEvent.clear(search());
    await userEvent.type(search(), "jinx");
    expect(names()).toEqual(["Jinx givrée"]);
    await userEvent.type(search(), "zzz");
    expect(screen.getByText("Rien ne correspond à ces filtres.")).toBeInTheDocument();
  });

  const facet = (name: string) => screen.getByRole("combobox", { name });
  const options = (name: string) => within(facet(name)).getAllByRole("option").map((o) => o.textContent);
  const openSkins = async (bridge = mk()) => {
    await open(bridge);
    await screen.findByRole("tab", { name: /Skins/ });
    await toSkins();
  };

  it("chaque filtre de skins donne le compte possédés / total de chaque valeur", async () => {
    await openSkins();
    expect(options("Champion")).toEqual(["Tous", "Ahri (1/2)", "Évelynn (0/1)", "Jinx (1/1)"]);
    expect(options("Gamme")).toEqual(["Toutes", "Argent (0/1)", "Hiver (1/1)", "Prairies (1/2)"]);
    // La rareté va de la plus courante à la plus rare, pas par ordre alphabétique.
    expect(options("Rareté")).toEqual(["Toutes", "Standard (1/1)", "Épique (1/2)", "Légendaire (0/1)"]);
    expect(options("Disponibilité")).toEqual(["Toutes", "Courant (2/3)", "Héritage (0/1)"]);
  });

  it("combine les filtres de skins, qui ne touchent pas l'onglet Champions", async () => {
    await openSkins();
    await userEvent.selectOptions(facet("Rareté"), "epic");
    expect(names()).toEqual(["Ahri des prés", "Évelynn d'été"]);
    await userEvent.selectOptions(facet("Champion"), "103");
    expect(names()).toEqual(["Ahri des prés"]);
    await userEvent.selectOptions(facet("Champion"), "");
    await userEvent.selectOptions(facet("Rareté"), "");
    await userEvent.selectOptions(facet("Gamme"), "Prairies");
    expect(names()).toEqual(["Ahri des prés", "Évelynn d'été"]);
    await userEvent.selectOptions(facet("Gamme"), "");
    await userEvent.selectOptions(facet("Disponibilité"), "legacy");
    expect(names()).toEqual(["Ahri d'argent"]);
    await userEvent.click(screen.getByRole("tab", { name: /Champions/ }));
    expect(names()).toHaveLength(4);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("n'affiche pas un filtre dont le client ne donne aucune valeur", async () => {
    const bridge = mk();
    bridge.getCollection.mockResolvedValue({ collection: many(3), issue: null });
    await openSkins(bridge);
    expect(facet("Champion")).toBeInTheDocument();
    for (const name of ["Gamme", "Rareté", "Disponibilité"]) expect(screen.queryByRole("combobox", { name })).toBeNull();
  });

  it("estime la valeur des skins possédés au prix boutique, en disant ce qui manque", async () => {
    await open(mk());
    const card = (await screen.findByText("Valeur estimée au prix boutique")).closest("div")!;
    expect(card).toHaveTextContent(/1\s350 RP/);
    expect(card).toHaveTextContent("1 skin possédé compté, 1 sans prix boutique");
  });

  it("sans prix boutique, aucune valeur n'est affichée", async () => {
    const bridge = mk();
    bridge.getCollection.mockResolvedValue({ collection: many(3), issue: null });
    await open(bridge);
    await screen.findByRole("tab", { name: /Skins/ });
    expect(screen.queryByText("Valeur estimée au prix boutique")).toBeNull();
  });

  it("filtre par poste d'après la tier list", async () => {
    const bridge = mk();
    await open(bridge);
    await press("Support");
    // Tier list d'exemple : Ahri est jouée mid et support, les autres non.
    expect(names()).toEqual(["Ahri"]);
    expect(bridge.getTierlist).toHaveBeenCalledWith(null, null, null, null);
  });

  it("sans serveur de stats, le filtre de poste laisse la place à une note", async () => {
    const bridge = mk();
    bridge.getTierlist.mockRejectedValue("unreachable");
    await open(bridge);
    expect(await screen.findByText(/Filtre par poste indisponible/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Support" })).toBeNull();
    expect(names()).toHaveLength(4);
  });

  it("pagine par 60 et revient à la première page quand un filtre change", async () => {
    const bridge = mk();
    bridge.getCollection.mockResolvedValue({ collection: many(130), issue: null });
    await open(bridge);
    await screen.findByRole("tab", { name: /Skins/ });
    await toSkins();
    expect(cards()).toHaveLength(60);
    expect(screen.getByText("Page 1 / 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page précédente" })).toHaveAttribute("aria-disabled", "true");
    await press("Page suivante");
    await press("Page suivante");
    expect(cards()).toHaveLength(10);
    expect(names()[0]).toBe("Skin 121");
    // Le bouton en butée reste atteignable : le clavier ne perd pas sa place.
    const next = screen.getByRole("button", { name: "Page suivante" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByText("Page 3 / 3")).toBeInTheDocument();
    await press("Possédés");
    expect(screen.getByText("Page 1 / 2")).toBeInTheDocument();
  });

  it("charge les images à la demande et se replie sur le portrait puis sur les initiales", async () => {
    await open(mk());
    await screen.findByRole("tab", { name: /Skins/ });
    await toSkins();
    const img = () => cards()[0]!.querySelector("img");
    await waitFor(() => expect(img()).toHaveAttribute("src", expect.stringContaining("/champion/tiles/Ahri_1.jpg")));
    expect(img()).toHaveAttribute("loading", "lazy");
    fireEvent.error(img()!);
    expect(img()!.getAttribute("src")).toMatch(/\/img\/champion\/Ahri\.png$/);
    fireEvent.error(img()!);
    expect(img()).toBeNull();
    expect(cards()[0]!.querySelector(".col-noimg")).toHaveTextContent("A");
  });

  it("client fermé : montre la dernière collection lue, avec sa date et son compte", async () => {
    const bridge = fakeBridge(idle("disconnected"));
    bridge.getCollection.mockResolvedValue({ collection: sampleCollection(), issue: "clientClosed" });
    await open(bridge);
    const note = await screen.findByRole("status", { name: "" });
    expect(note).toHaveTextContent("Client League fermé");
    expect(note).toHaveTextContent("Lavande#EUW");
    expect(note).toHaveTextContent("20 décembre 2026");
    expect(names()).toHaveLength(4);
  });

  it("client fermé sans collection gardée : explique quoi faire", async () => {
    const bridge = fakeBridge(idle("disconnected"));
    bridge.getCollection.mockResolvedValue({ collection: null, issue: "clientClosed" });
    await open(bridge);
    expect(await screen.findByText(/Ouvre le client League/)).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("relit quand le client s'ouvre", async () => {
    const bridge = fakeBridge(idle("disconnected"));
    bridge.getCollection.mockResolvedValueOnce({ collection: null, issue: "clientClosed" });
    await open(bridge);
    await screen.findByText(/Ouvre le client League/);
    act(() => bridge.emit(idle("connected")));
    expect(await screen.findByRole("tab", { name: /Champions/ })).toBeInTheDocument();
  });

  it("lecture impossible : message et nouvel essai à la demande", async () => {
    const bridge = mk();
    bridge.getCollection.mockResolvedValueOnce({ collection: null, issue: "readFailed" });
    await open(bridge);
    expect(await screen.findByRole("alert")).toHaveTextContent("ne donne pas encore ta collection");
    await press("Réessayer");
    expect(await screen.findByRole("tab", { name: /Champions/ })).toBeInTheDocument();
  });

  it("réessaie seul trois fois quand l'inventaire n'est pas prêt", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = mk();
    bridge.getCollection.mockResolvedValue({ collection: null, issue: "readFailed" });
    await open(bridge);
    await screen.findByRole("alert");
    const calls = () => bridge.getCollection.mock.calls.length;
    const first = calls();
    for (let i = 0; i < 6; i++) await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(calls()).toBe(first + 3);
  });

  it("garde l'écran utilisable quand la commande échoue", async () => {
    const bridge = mk();
    bridge.getCollection.mockRejectedValueOnce("boom");
    await open(bridge);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await press("Réessayer");
    expect(await screen.findByRole("tab", { name: /Champions/ })).toBeInTheDocument();
  });

  it("« Actualiser » relit sans vider la page", async () => {
    const bridge = mk();
    await open(bridge);
    await screen.findByRole("tab", { name: /Champions/ });
    let release: (v: CollectionView) => void = () => {};
    bridge.getCollection.mockReturnValueOnce(new Promise((r) => (release = r)));
    await press("Actualiser");
    expect(names()).toHaveLength(4);
    act(() => release({ collection: sampleCollection({ champions: [{ id: 103, name: "Ahri", owned: true }] }), issue: null }));
    await waitFor(() => expect(within(screen.getByRole("tabpanel")).getAllByRole("listitem")).toHaveLength(1));
  });
});
