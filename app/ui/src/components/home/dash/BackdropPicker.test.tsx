import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../../App";
import { BridgeContext } from "../../../bridge";
import { sampleState } from "../../../fixtures";
import { fakeBridge } from "../../../testing";

beforeEach(() => localStorage.clear());

const start = () => {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  return bridge;
};
const open = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Image d'accueil" }));
  return screen.findByRole("dialog", { name: "Image d'accueil" });
};
const scene = () => [...document.querySelectorAll<HTMLImageElement>(".scene img")].at(-1)?.src;
const kept = () => localStorage.getItem("hpl.backdrop");

describe("image d'accueil", () => {
  it("ne demande rien avant l'ouverture, puis applique et retient le skin choisi", async () => {
    const bridge = start();
    await screen.findByRole("button", { name: "Image d'accueil" });
    await waitFor(() => expect(scene()).toMatch(/Ahri_0\.jpg$/));
    expect(bridge.getChampionSkins).not.toHaveBeenCalled();
    const box = await open();
    expect(within(box).getByRole("button", { name: "Automatique" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(await within(box).findByRole("button", { name: "Ahri popstar" }));
    expect(bridge.getChampionSkins).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(scene()).toMatch(/centered\/Ahri_4\.jpg$/));
    expect(within(box).getByRole("button", { name: "Ahri popstar" })).toHaveAttribute("aria-pressed", "true");
    // Au lancement suivant.
    cleanup();
    start();
    await waitFor(() => expect(scene()).toMatch(/centered\/Ahri_4\.jpg$/));
    await userEvent.click(within(await open()).getByRole("button", { name: "Automatique" }));
    await waitFor(() => expect(scene()).toMatch(/Ahri_0\.jpg$/));
    expect(kept()).toBeNull();
  });

  it("la recherche réduit la liste, un autre champion montre ses skins", async () => {
    const bridge = start();
    const box = await open();
    await userEvent.type(within(box).getByRole("searchbox"), "ORI");
    const names = [...box.querySelectorAll(".hbg-side li")].map((li) => li.textContent);
    expect(names).toEqual(["Orianna"]);
    await userEvent.click(within(box).getByRole("button", { name: "Orianna" }));
    await waitFor(() => expect(bridge.getChampionSkins).toHaveBeenLastCalledWith(61));
    await userEvent.click(within(box).getByRole("button", { name: "Classique" }));
    expect(JSON.parse(kept()!)).toEqual({ champion: 61, skin: 0 });
    await userEvent.clear(within(box).getByRole("searchbox"));
    await userEvent.type(within(box).getByRole("searchbox"), "zzz");
    expect(within(box).getByText("Aucun champion trouvé.")).toBeInTheDocument();
  });

  it("au clavier : une seule étape dans la liste, les flèches y circulent, Échap ferme", async () => {
    start();
    const box = await open();
    expect(within(box).getByRole("searchbox")).toHaveFocus();
    await userEvent.tab();
    const rows = [...box.querySelectorAll<HTMLElement>(".hbg-side li button")];
    expect(rows.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    const at = rows.indexOf(document.activeElement as HTMLElement);
    expect(rows[at]).toHaveTextContent("Ahri");
    await userEvent.keyboard("{ArrowDown}");
    expect(rows[(at + 1) % rows.length]).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Image d'accueil" })).toHaveFocus();
  });

  it("skins injoignables : l'apparence de base reste, et on peut réessayer", async () => {
    const bridge = start();
    bridge.getChampionSkins.mockRejectedValueOnce("unreachable");
    const box = await open();
    expect(await within(box).findByRole("alert")).toHaveTextContent("Les skins n'ont pas pu être chargés.");
    expect(within(box).getByRole("button", { name: "Classique" })).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Réessayer" }));
    expect(await within(box).findByRole("button", { name: "Ahri popstar" })).toBeInTheDocument();
    expect(within(box).queryByRole("alert")).toBeNull();
  });

  it("s'ouvre et se ferme là où le défilement rend une promesse", async () => {
    const scroll = vi.fn(() => Promise.resolve());
    Object.assign(Element.prototype, { scrollIntoView: scroll });
    start();
    await open();
    expect(scroll).toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Image d'accueil" })).toBeInTheDocument();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("vignette absente : celle de l'apparence de base", async () => {
    start();
    const box = await open();
    const img = () => within(box).getByRole("button", { name: "Ahri popstar" }).querySelector("img")!;
    await within(box).findByRole("button", { name: "Ahri popstar" });
    expect(img().src).toMatch(/loading\/Ahri_4\.jpg$/);
    fireEvent.error(img());
    expect(img().src).toMatch(/loading\/Ahri_0\.jpg$/);
  });

  it.each(["pas du json", '{"champion":"x","skin":1}', '{"champion":103,"skin":-1}'])("choix illisible (%s) : automatique", async (bad) => {
    localStorage.setItem("hpl.backdrop", bad);
    start();
    await waitFor(() => expect(scene()).toMatch(/Ahri_0\.jpg$/));
  });
});
