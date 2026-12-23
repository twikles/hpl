import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../App";
import { BridgeContext } from "../../bridge";
import { sampleCatalog, sampleProBuilds, sampleState } from "../../fixtures";
import { fakeBridge, type FakeBridge } from "../../testing";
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

describe("Pro builds", () => {
  it("liste les parties : joueur, ancienneté, résultat écrit et compte probable signalé", async () => {
    const { bridge } = show();
    await screen.findByText("Exemple Un");
    expect(bridge.getProBuilds).toHaveBeenCalledWith(103, "mid", null);
    const [first, second] = rows();
    expect(first!.textContent).toContain("Victoire");
    expect(first!.textContent).not.toContain("probable");
    expect(second!.textContent).toContain("Défaite");
    expect(second!.textContent).toContain("probable");
    expect(second!.textContent).toContain("homonyme");
    expect(first!.textContent).toMatch(/il y a|\d/);
  });

  it("en compact, la marque « ? » laisse toute la ligne au nom", async () => {
    show(undefined, true);
    await screen.findAllByRole("listitem");
    expect(document.querySelector(".pro-flag")).not.toBeNull();
    expect(document.querySelector(".pro-name .pro-flag")).toBeNull();
  });

  it("en compact, la source garde nom, licence et adresses, sans protocole", async () => {
    show(undefined, true);
    const source = sampleProBuilds().source;
    const note = await screen.findByText(/Leaguepedia/);
    const text = note.closest("footer")!.textContent;
    for (const part of [source.name, source.license, "lol.fandom.com", "creativecommons.org/licenses/by-sa/3.0"]) expect(text).toContain(part);
    expect(text).not.toContain("https://");
  });

  it("explique « probable » à l'écran et nomme le KDA", async () => {
    show();
    await screen.findByText("Exemple Un");
    expect(screen.getByText("« probable » : compte supposé, peut-être un homonyme.")).toBeTruthy();
    expect(rows()[0]!.textContent).toContain("KDA 9 / 2 / 7");
  });

  it("cite la source et sa licence avec les deux adresses", async () => {
    show();
    await screen.findByText("Exemple Un");
    const source = sampleProBuilds().source;
    const note = screen.getByRole("contentinfo");
    for (const part of [source.name, source.license, source.url, source.licenseUrl]) expect(note.textContent).toContain(part);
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

  it("vide : aucun pro sur ce champion, sans mention de licence", async () => {
    show((b) => b.getProBuilds.mockResolvedValue(sampleProBuilds({ games: [] })));
    await screen.findByText("Aucun pro sur ce champion pour l'instant.");
    expect(screen.queryByRole("contentinfo")).toBeNull();
    expect(screen.queryByRole("list", { name: "Parties de pros" })).toBeNull();
  });

  it.each(["not_found", "server"])("%s : serveur trop ancien, sans bouton réessayer", async (err) => {
    show((b) => b.getProBuilds.mockRejectedValue(err));
    await screen.findByText(/Serveur trop ancien/);
    expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull();
  });

  it("autre erreur : message et nouvel essai", async () => {
    const { bridge } = show((b) => b.getProBuilds.mockRejectedValueOnce("unreachable"));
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

  it("sélection : bloc dans la colonne des builds, pour le champion et la voie", async () => {
    const bridge = fakeBridge(sampleState());
    bridge.getProBuilds.mockResolvedValue(sampleProBuilds());
    app(bridge, "selection");
    const column = await screen.findByRole("region", { name: "Champion" });
    await waitFor(() => expect(within(column).getByText("Exemple Un")).toBeTruthy());
    expect(bridge.getProBuilds).toHaveBeenCalledWith(103, "mid", null);
  });

  it("page champion : filtre Tous / Pro", async () => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getProBuilds.mockResolvedValue(sampleProBuilds());
    app(bridge);
    await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
    await screen.findByRole("table");
    await userEvent.click((await screen.findAllByRole("button", { name: "Ouvrir la page de Ahri" }))[0]!);
    const filter = await screen.findByRole("group", { name: "Builds à afficher" });
    expect(bridge.getProBuilds).not.toHaveBeenCalled();
    await userEvent.click(within(filter).getByRole("button", { name: "Pro" }));
    await act(async () => {});
    expect(await screen.findByText("Exemple Un")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Build du patch" })).toBeNull();
    await userEvent.click(within(filter).getByRole("button", { name: "Tous" }));
    expect(screen.queryByText("Exemple Un")).toBeNull();
  });
});
