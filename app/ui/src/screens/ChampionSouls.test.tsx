import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../App";
import { BridgeContext } from "../bridge";
import { sampleSouls, sampleState } from "../fixtures";
import { fakeBridge, type FakeBridge } from "../testing";

const idle = () => fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));

async function open(bridge: FakeBridge) {
  render(
    <BridgeContext.Provider value={bridge}>
      <App />
    </BridgeContext.Provider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: /Tier list/ }));
  await screen.findByRole("table");
  await userEvent.click((await screen.findAllByRole("button", { name: "Ouvrir la page de Ahri" }))[0]!);
  return screen.findByRole("region", { name: "Âmes de dragon" });
}

describe("Page champion : âmes de dragon", () => {
  it("chaque taux porte son nombre de parties, l'ensemble sa période", async () => {
    const bridge = idle();
    bridge.getChampionSouls.mockResolvedValue(sampleSouls());
    const box = await open(bridge);
    expect(await within(box).findByLabelText(/412 parties dont l'âme est connue, depuis le/)).toHaveAccessibleName(/251 sans âme/);
    const fire = within(box).getByRole("row", { name: /Infernale/ });
    expect(fire).toHaveTextContent(/84,8\s% · 46 parties/);
    expect(fire).toHaveTextContent(/22,0\s% · 41 parties/);
    // 41 parties : sous le seuil des 50, le taux reste neutre.
    expect(within(fire).getByText(/22,0/)).not.toHaveClass("low");
    expect(within(box).getByRole("row", { name: /Hextech/ })).toHaveTextContent("moins de 30 parties");
    expect(bridge.getChampionSouls).toHaveBeenLastCalledWith(103, "mid", "DIAMOND", null);
  });

  it("aucune partie connue : données en cours", async () => {
    const bridge = idle();
    bridge.getChampionSouls.mockResolvedValue({ ...sampleSouls(), games: 0, sinceMs: null, noSoul: 0, souls: [] });
    const box = await open(bridge);
    expect(await within(box).findByText(/Données en cours/)).toBeInTheDocument();
    expect(within(box).queryByRole("table")).not.toBeInTheDocument();
  });

  it("route absente (404) : données en cours", async () => {
    const box = await open(idle());
    expect(await within(box).findByText(/Données en cours/)).toBeInTheDocument();
  });

  it("autre erreur : indisponible, pas « en cours »", async () => {
    const bridge = idle();
    bridge.getChampionSouls.mockRejectedValue("server_error");
    const box = await open(bridge);
    expect(await within(box).findByText("Âmes de dragon indisponibles pour le moment.")).toBeInTheDocument();
  });

  it("assez de parties en tout mais aucun côté au minimum : le dit", async () => {
    const bridge = idle();
    bridge.getChampionSouls.mockResolvedValue({ ...sampleSouls(), games: 12, souls: [] });
    const box = await open(bridge);
    expect(await within(box).findByText("Aucune âme n'a encore 30 parties d'un côté.")).toBeInTheDocument();
  });
});
