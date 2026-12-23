import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { fakeBridge, type FakeBridge } from "../../testing";
import type { LcuState } from "../../generated/LcuState";
import StatusButton from "./StatusButton";

function setup(lcu: LcuState | undefined = "connected", prepare: (b: FakeBridge) => void = () => {}) {
  const bridge = fakeBridge(null);
  prepare(bridge);
  const onSettings = vi.fn();
  render(
    <BridgeContext.Provider value={bridge}>
      <StatusButton lcu={lcu} onSettings={onSettings} />
    </BridgeContext.Provider>,
  );
  return { bridge, onSettings };
}

const open = async () => {
  await userEvent.click(screen.getByRole("button", { name: /État de HPL/ }));
  return screen.getByRole("dialog", { name: "État de HPL" });
};

afterEach(() => vi.useRealTimers());

describe("StatusButton", () => {
  it("stays quiet when everything works", async () => {
    setup();
    expect((await screen.findByRole("button", { name: "État de HPL : tout va bien" })).textContent).toBe("");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const panel = await open();
    expect(within(panel).getByText("Le serveur HPL répond.")).toBeInTheDocument();
    expect(within(panel).getByText("Client League détecté.")).toBeInTheDocument();
  });

  it("says the server cannot be reached and offers to retry or open the settings", async () => {
    const { bridge, onSettings } = setup("connected", (b) => b.checkServer.mockRejectedValue("unreachable"));
    expect(await screen.findByRole("status")).toHaveTextContent("Serveur injoignable");
    const panel = await open();
    expect(within(panel).getByText(/Vérifie ta connexion/)).toBeInTheDocument();
    bridge.checkServer.mockResolvedValue(undefined);
    await userEvent.click(within(panel).getByRole("button", { name: "Réessayer" }));
    expect(await within(panel).findByText("Le serveur HPL répond.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(onSettings).not.toHaveBeenCalled();
  });

  it("names a refused key and leads to the settings", async () => {
    const { onSettings } = setup("connected", (b) => b.checkServer.mockRejectedValue("unauthorized"));
    expect(await screen.findByRole("status")).toHaveTextContent("Clé refusée");
    const panel = await open();
    await userEvent.click(within(panel).getByRole("button", { name: "Ouvrir les Réglages" }));
    expect(onSettings).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not warn when League is simply closed, but says what to do", async () => {
    setup("disconnected");
    await screen.findByRole("button", { name: /État de HPL/ });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const panel = await open();
    expect(within(panel).getByText(/Client League non détecté\. Lance League/)).toBeInTheDocument();
  });

  it("checks again every minute, only while the window is shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = setup();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(bridge.checkServer).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(bridge.checkServer).toHaveBeenCalledTimes(2);
    act(() => bridge.emitVisible(false));
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(bridge.checkServer).toHaveBeenCalledTimes(2);
  });

  it("sends a problem report and says so", async () => {
    const { bridge } = setup();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    const form = screen.getByRole("dialog", { name: "Signaler un problème" });
    expect(within(form).getByText(/sont masqués/)).toBeInTheDocument();
    const send = within(form).getByRole("button", { name: "Envoyer" });
    expect(send).toBeDisabled();
    await userEvent.type(within(form).getByRole("textbox"), "L'overlay reste vide");
    await userEvent.click(send);
    expect(bridge.sendReport).toHaveBeenCalledWith("L'overlay reste vide", false);
    expect(within(form).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(await within(form).findByText("Envoyé. Merci !")).toBeInTheDocument();
    await userEvent.click(within(form).getByRole("button", { name: "Fermer la fenêtre de signalement" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the text when sending fails", async () => {
    setup("connected", (b) => b.sendReport.mockRejectedValueOnce("unreachable").mockRejectedValueOnce("not_found"));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    const form = screen.getByRole("dialog", { name: "Signaler un problème" });
    await userEvent.type(within(form).getByRole("textbox"), "boum");
    await userEvent.click(within(form).getByRole("button", { name: "Envoyer" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Pas envoyé : le serveur est injoignable.");
    expect(within(form).getByRole("textbox")).toHaveValue("boum");
    await userEvent.click(within(form).getByRole("button", { name: "Envoyer" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("ne prend pas encore les signalements");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Signaler un problème" })).not.toBeInTheDocument();
  });

  it("offers to attach the crash of the last launch, and sends nothing by itself", async () => {
    const { bridge } = setup("connected", (b) => b.hasLastCrash.mockResolvedValue(true));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    const form = screen.getByRole("dialog", { name: "Signaler un problème" });
    const attach = await within(form).findByRole("checkbox", { name: /Joindre le détail du plantage/i });
    expect(attach).toBeChecked();
    expect(bridge.sendReport).not.toHaveBeenCalled();
    // Nothing to type: the crash is enough.
    await userEvent.click(within(form).getByRole("button", { name: "Envoyer" }));
    expect(bridge.sendReport).toHaveBeenCalledWith("Plantage au lancement précédent.", true);
  });

  it("leaves the crash out when the box is unticked", async () => {
    const { bridge } = setup("connected", (b) => b.hasLastCrash.mockResolvedValue(true));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    const form = screen.getByRole("dialog", { name: "Signaler un problème" });
    await userEvent.click(await within(form).findByRole("checkbox"));
    const send = within(form).getByRole("button", { name: "Envoyer" });
    expect(send).toBeDisabled();
    await userEvent.type(within(form).getByRole("textbox"), "boum");
    await userEvent.click(send);
    expect(bridge.sendReport).toHaveBeenCalledWith("boum", false);
  });
});
