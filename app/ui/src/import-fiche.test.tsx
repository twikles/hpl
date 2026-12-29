import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState, sampleStats } from "./fixtures";
import { fakeBridge, type FakeBridge } from "./testing";

const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));

/** La fiche d'Ahri, avec la sélection en cours sur Ahri mid. */
async function open(over: Parameters<typeof sampleState>[0] = {}): Promise<FakeBridge> {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", ...over }));
  bridge.getChampionStats.mockImplementation((_id, role) => Promise.resolve({ ...sampleStats(), role: role! } as never));
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="tierlist" />
    </BridgeContext.Provider>,
  );
  await userEvent.click((await screen.findAllByRole("button", { name: /Ahri/ }))[0]!);
  await wait();
  return bridge;
}
const importer = () => screen.queryByRole("button", { name: "Importer ce build" });

describe("« Importer ce build »", () => {
  it("disparaît quand la page montre une autre voie que la sélection", async () => {
    await open();
    expect(importer()).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("group", { name: "Rôle" })).getByRole("button", { name: /^Support/ }));
    await wait();
    expect(importer()).not.toBeInTheDocument();
  });

  it("reste là quand la sélection a choisi une autre variante : la fiche importe celle qu'elle montre", async () => {
    await open({ buildChoice: { runes: 1, core: 0, page: 0 } });
    expect(importer()).toBeInTheDocument();
  });

  it("un import raté est dit", async () => {
    const bridge = await open();
    bridge.importNow.mockRejectedValue("failed");
    await userEvent.click(importer()!);
    expect(await screen.findByText("L'import a échoué.")).toBeInTheDocument();
  });
});
