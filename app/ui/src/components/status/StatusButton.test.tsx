import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import { fakeBridge, type FakeBridge } from "../../testing";
import type { LcuState } from "../../generated/LcuState";
import HplState from "./HplState";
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

const down = (b: FakeBridge) => {
  b.checkServer.mockRejectedValue("unreachable");
  return b;
};

const open = async () => {
  await userEvent.click(await screen.findByRole("button", { name: /^(Serveur|Clé|Erreur)/ }));
  return screen.getByRole("dialog", { name: "État de HPL" });
};

afterEach(() => vi.useRealTimers());

describe("StatusButton", () => {
  it("shows nothing when everything works, or when League is simply closed", async () => {
    const { bridge } = setup("disconnected");
    await waitFor(() => expect(bridge.checkServer).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says the server cannot be reached and offers to retry or open the settings", async () => {
    const { bridge, onSettings } = setup("connected", (b) => b.checkServer.mockRejectedValue("unreachable"));
    expect(await screen.findByRole("status")).toHaveTextContent("Serveur injoignable");
    const panel = await open();
    expect(within(panel).getByText(/Vérifie ta connexion/)).toBeInTheDocument();
    bridge.checkServer.mockResolvedValue(undefined);
    await userEvent.click(within(panel).getByRole("button", { name: "Réessayer" }));
    expect(await within(panel).findByText("Le serveur HPL répond.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Serveur rétabli" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button")).not.toBeInTheDocument());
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

  it("tells the state of HPL in the settings, with what to do when League is closed", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(null)}>
        <HplState lcu="disconnected" />
      </BridgeContext.Provider>,
    );
    const state = screen.getByRole("list", { name: "État de HPL" });
    expect(await within(state).findByText("Le serveur HPL répond.")).toBeInTheDocument();
    expect(state).toHaveTextContent(/Client League non détecté/);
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
    const { bridge } = setup("connected", down);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    const form = screen.getByRole("dialog", { name: "Signaler un problème" });
    expect(within(form).getByText(/Envoyé avec la version et les journaux\. Données sensibles masquées/)).toBeInTheDocument();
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
    setup("connected", (b) => down(b).sendReport.mockRejectedValueOnce("unreachable").mockRejectedValueOnce("not_found"));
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
    const { bridge } = setup("connected", (b) => down(b).hasLastCrash.mockResolvedValue(true));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Signaler un problème" }));
    const form = screen.getByRole("dialog", { name: "Signaler un problème" });
    const attach = await within(form).findByRole("checkbox", { name: /Joindre le détail/i });
    expect(attach).toBeChecked();
    expect(bridge.sendReport).not.toHaveBeenCalled();
    // Nothing to type: the crash is enough.
    await userEvent.click(within(form).getByRole("button", { name: "Envoyer" }));
    expect(bridge.sendReport).toHaveBeenCalledWith("Plantage au lancement précédent.", true);
  });

  it("leaves the crash out when the box is unticked", async () => {
    const { bridge } = setup("connected", (b) => down(b).hasLastCrash.mockResolvedValue(true));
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
