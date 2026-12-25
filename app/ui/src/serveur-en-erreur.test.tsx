import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { sampleState, sampleStats } from "./fixtures";
import { fakeBridge } from "./testing";

const wait = () => act(() => new Promise<void>((r) => setTimeout(r, 100)));

async function openAhri(err: string) {
  const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", stats: null, selection: null }));
  bridge.getChampionStats.mockRejectedValue(err);
  bridge.getChampionMatchups.mockRejectedValue(err);
  render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="tierlist" />
    </BridgeContext.Provider>,
  );
  await userEvent.click((await screen.findAllByRole("button", { name: /Ahri/ }))[0]!);
  await wait();
  return bridge;
}
const build = () => screen.getByRole("region", { name: "Build du patch" });

describe("fiche champion, serveur en erreur", () => {
  it.each([
    ["server", "Le serveur n'a pas pu répondre"],
    ["unauthorized", "Clé d'accès refusée"],
  ])("%s : la panne est dite, pas « pas encore de build », et se retente", async (err, text) => {
    const bridge = await openAhri(err);
    expect(screen.queryByText(/Pas encore de build/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pas encore assez de parties pour comparer/)).not.toBeInTheDocument();
    expect(within(build()).getByRole("alert")).toHaveTextContent(text);
    bridge.getChampionStats.mockResolvedValue({ ...sampleStats(), championId: 103 });
    await userEvent.click(within(build()).getByRole("button", { name: "Réessayer" }));
    await wait();
    expect(screen.queryByText(new RegExp(text))).not.toBeInTheDocument();
  });

  it("sans donnée, le message d'absence reste", async () => {
    await openAhri("not_found");
    expect(screen.getByText(/Pas encore de build/)).toBeInTheDocument();
    expect(within(build()).queryByRole("alert")).not.toBeInTheDocument();
  });
});
