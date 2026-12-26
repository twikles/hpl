import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, sampleProBuilds, sampleState } from "../../fixtures";
import { fakeBridge, type FakeBridge, withTierTable, buildTab, openScreen } from "../../testing";
import ProBuilds from "./ProBuilds";

afterEach(cleanup);

function show(prepare?: (b: FakeBridge) => void, compact = false) {
  const bridge = fakeBridge(null);
  bridge.getProBuilds.mockResolvedValue(sampleProBuilds());
  prepare?.(bridge);
  const view = render(
    <BridgeContext.Provider value={bridge}>
      <ProBuilds championId={103} role="mid" catalog={sampleCatalog()} compact={compact} />
    </BridgeContext.Provider>,
  );
  return { bridge, view };
}
const rows = () => within(screen.getByRole("list", { name: "Parties de pros" })).getAllByRole("listitem");

withTierTable();

describe("Pro builds", () => {
  it("liste les parties : joueur, résultat en lettre et en toutes lettres, compte probable signalé", async () => {
    const { bridge } = show();
    await screen.findByText("Exemple Un");
    expect(bridge.getProBuilds).toHaveBeenCalledWith(103, "mid", null);
    const [first, second] = rows();
    expect(first!.querySelector(".pb-res")!.textContent).toBe("VVictoire");
    expect(second!.querySelector(".pb-res")!.textContent).toBe("DDéfaite");
    expect(first!.textContent).not.toContain("probable");
    const flag = second!.querySelector(".pro-flag")!;
    expect(flag.textContent).toContain("probable");
    expect(flag.getAttribute("data-tip")).toContain("homonyme");
  });

  const cells = (row: Element) => [...row.querySelector(".pb-line")!.children].map((c) => c.classList[0]);

  it("page champion : les colonnes dans l'ordre de lecture", async () => {
    show();
    await screen.findByText("Exemple Un");
    const row = rows()[0]!;
    expect(cells(row)).toEqual(["pb-when", "pb-where", "pb-player", "pb-spells", "pb-runes", "pb-items", "pb-vs", "pb-kda", "pb-chev"]);
    expect(row.querySelector(".pb-when")!.textContent).toContain("28:30");
    expect(row.querySelector(".pb-where")!.textContent).toBe("KR26.14");
    expect(row.querySelector(".pb-player")!.textContent).toContain("Équipe Lavande");
    expect(row.querySelector(".pb-kda")!.textContent).toBe("KDA 9/2/78,0 KDA");
    expect(row.querySelector(".pb-vs .pro-icon")).not.toBeNull();
    expect(row.querySelectorAll(".pb-spells .pro-icon")).toHaveLength(2);
    expect(row.querySelectorAll(".pb-runes .pro-icon")).toHaveLength(2);
    // Six cases, puis le bibelot : les colonnes restent alignées.
    expect(row.querySelectorAll(".pb-items .pro-icon")).toHaveLength(7);
  });

  it("colonne de la sélection : joueur et ancienneté, runes, deux objets", async () => {
    show(undefined, true);
    await screen.findByText("Exemple Un");
    const row = rows()[0]!;
    expect(cells(row)).toEqual(["pb-player", "pb-runes", "pb-items"]);
    expect(row.querySelector(".pb-player time")).not.toBeNull();
    expect(row.querySelectorAll(".pb-items .pro-icon")).toHaveLength(2);
    // Ce qui n'est pas montré reste dit.
    expect(row.textContent).toContain("KDA 9/2/7");
    expect(row.textContent).toContain("Victoire");
  });

  it("les deux objets montrés sont des objets finis quand on en connaît les prix", async () => {
    const data = sampleProBuilds();
    data.games = [{ ...data.games[0]!, items: [1001, 3089, 3157] }];
    const catalog = { ...sampleCatalog(), itemGold: { 1001: 300, 3089: 3600, 3157: 3000 } };
    const bridge = fakeBridge(null);
    bridge.getProBuilds.mockResolvedValue(data);
    render(
      <BridgeContext.Provider value={bridge}>
        <ProBuilds championId={103} role="mid" catalog={{ ...catalog, itemIcons: { 1001: "a.png", 3089: "b.png", 3157: "c.png" } }} compact />
      </BridgeContext.Provider>,
    );
    await screen.findByText("Exemple Un");
    expect([...rows()[0]!.querySelectorAll(".pb-items img")].map((i) => i.getAttribute("src"))).toEqual(["b.png", "c.png"]);
  });

  it.each([false, true])("compact %s : un clic déplie la page de runes et l'inventaire, un second replie", async (compact) => {
    show(undefined, compact);
    await screen.findByText("Exemple Un");
    const [first, second] = rows();
    const line = first!.querySelector<HTMLButtonElement>(".pb-line")!;
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(first!.querySelector(".pb-detail")).toBeNull();
    await userEvent.click(line);
    expect(line.getAttribute("aria-expanded")).toBe("true");
    const detail = first!.querySelector<HTMLElement>(".pb-detail")!;
    expect(line.getAttribute("aria-controls")).toBe(detail.id);
    expect(within(within(detail).getByRole("group", { name: "Runes" })).getAllByRole("img")).toHaveLength(9);
    // Trois objets et le bibelot, sans chevron d'ordre : ce n'est pas l'ordre d'achat.
    expect(within(within(detail).getByRole("group", { name: "Inventaire de fin de partie" })).getAllByRole("button")).toHaveLength(4);
    expect(detail.querySelector(".cp-chev")).toBeNull();
    await userEvent.click(second!.querySelector(".pb-line")!);
    expect(first!.querySelector(".pb-detail")).toBeNull();
    await userEvent.click(second!.querySelector(".pb-line")!);
    expect(second!.querySelector(".pb-detail")).toBeNull();
  });

  it("le détail compact redonne KDA, adversaire et durée", async () => {
    show(undefined, true);
    await screen.findByText("Exemple Un");
    await userEvent.click(rows()[0]!.querySelector(".pb-line")!);
    const facts = rows()[0]!.querySelector(".pb-facts")!;
    expect(facts.textContent).toContain("9/2/7");
    expect(facts.textContent).toContain("28:30");
    expect(facts.querySelector(".pro-icon")).not.toBeNull();
  });

  it("l'ancienneté est courte à l'écran et entière pour les lecteurs d'écran", async () => {
    show();
    await screen.findByText("Exemple Un");
    const age = rows()[0]!.querySelector("time")!;
    expect(age.getAttribute("dateTime")).toBe(new Date(sampleProBuilds().games[0]!.playedAtMs).toISOString());
    expect(age.querySelector("[aria-hidden]")!.textContent!.length).toBeLessThan(8);
    expect(age.querySelector(".sr-only")!.textContent!.length).toBeGreaterThan(0);
  });

  it("rien sous la liste : ni source ni légende", async () => {
    const { view } = show();
    await screen.findByText("Exemple Un");
    expect(screen.queryByText(/Leaguepedia/)).toBeNull();
    expect(screen.queryByText(/peut-être un homonyme\.$/, { selector: "p" })).toBeNull();
    expect(view.container.querySelector(".pro-list")!.nextElementSibling).toBeNull();
  });

  it.each([false, true])("compact %s : le bouton « i » donne la source, la licence et les deux adresses", async (compact) => {
    show(undefined, compact);
    await screen.findByText("Exemple Un");
    const button = screen.getByRole("button", { name: "Source de la liste" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const source = sampleProBuilds().source;
    const note = screen.getByRole("contentinfo");
    for (const part of [source.name, source.license, source.url, source.licenseUrl]) expect(note.textContent).toContain(part);
    await userEvent.keyboard("{Escape}");
    await userEvent.unhover(button);
    expect(screen.queryByRole("contentinfo")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("la source se lit aussi au survol, et au clavier", async () => {
    show();
    await screen.findByText("Exemple Un");
    const button = screen.getByRole("button", { name: "Source de la liste" });
    await userEvent.hover(button);
    expect(screen.getByRole("contentinfo")).toBeTruthy();
    await userEvent.unhover(button);
    expect(screen.queryByRole("contentinfo")).toBeNull();
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("contentinfo")).toBeTruthy();
  });

  it.each([false, true])("compact %s : équipe, région et patch restent lisibles sans souris", async (compact) => {
    show(undefined, compact);
    await screen.findByText("Exemple Un");
    expect([...rows()[0]!.querySelectorAll(".sr-only")].map((e) => e.textContent)).toContain("Équipe Lavande · KR · Patch 26.14");
  });

  it("filtre par région", async () => {
    const { bridge } = show();
    await screen.findByText("Exemple Un");
    await userEvent.click(screen.getByRole("button", { name: "Corée" }));
    expect(bridge.getProBuilds).toHaveBeenLastCalledWith(103, "mid", "kr");
    expect(screen.getByRole("button", { name: "Corée" }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Toutes" }));
    expect(bridge.getProBuilds).toHaveBeenLastCalledWith(103, "mid", null);
  });

  it("vide : aucun pro sur ce champion, sans bouton de source", async () => {
    show((b) => b.getProBuilds.mockResolvedValue(sampleProBuilds({ games: [] })));
    await screen.findByText("Aucun pro sur ce champion pour l'instant.");
    expect(screen.queryByRole("button", { name: "Source de la liste" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Parties de pros" })).toBeNull();
  });

  it("not_found : serveur trop ancien, sans bouton réessayer", async () => {
    show((b) => b.getProBuilds.mockRejectedValue("not_found"));
    await screen.findByText(/Serveur trop ancien/);
    expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull();
  });

  it.each(["unreachable", "server"])("%s : message et nouvel essai", async (err) => {
    const { bridge } = show((b) => b.getProBuilds.mockRejectedValueOnce(err));
    await userEvent.click(await screen.findByRole("button", { name: "Réessayer" }));
    await screen.findByText("Exemple Un");
    expect(bridge.getProBuilds).toHaveBeenCalledTimes(2);
  });
});

describe("Pro builds à l'écran", () => {
  const app = (bridge: FakeBridge, tab?: string) =>
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab={tab as never} />
      </BridgeContext.Provider>,
    );

  it("sélection : onglet Pros du build, pour le champion et la voie", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getProBuilds.mockResolvedValue(sampleProBuilds());
    app(bridge, "selection");
    await buildTab("Pros");
    const column = await screen.findByRole("region", { name: "Champion" });
    await waitFor(() => expect(within(column).getByText("Exemple Un")).toBeTruthy());
    expect(bridge.getProBuilds).toHaveBeenCalledWith(103, "mid", null);
  });

  it("page champion : onglets Build / Pro Builds", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getProBuilds.mockResolvedValue(sampleProBuilds());
    app(bridge);
    await openScreen(/Tier list/);
    await screen.findByRole("table");
    await userEvent.click((await screen.findAllByRole("button", { name: "Ouvrir la page de Ahri" }))[0]!);
    const filter = await screen.findByRole("group", { name: "Contenu" });
    expect(bridge.getProBuilds).not.toHaveBeenCalled();
    await userEvent.click(within(filter).getByRole("button", { name: "Pro Builds" }));
    await act(async () => {});
    expect(await screen.findByText("Exemple Un")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Build du patch" })).toBeNull();
    await userEvent.click(within(filter).getByRole("button", { name: "Build" }));
    expect(screen.queryByText("Exemple Un")).toBeNull();
  });
});
