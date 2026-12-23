import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BridgeContext } from "../../bridge";
import type { DeviceList } from "../../generated/DeviceList";
import type { DeviceState } from "../../generated/DeviceState";
import { fakeBridge } from "../../testing";
import DeviceBanner from "./DeviceBanner";
import DevicesPanel from "./DevicesPanel";

const state = (over: Partial<DeviceState> = {}): DeviceState => ({ gate: "enforce", status: "pending", code: "abcdef012345", admin: false, ...over });

const wrap = (bridge: ReturnType<typeof fakeBridge>, ui: React.ReactNode) =>
  render(<BridgeContext.Provider value={bridge}>{ui}</BridgeContext.Provider>);

const list: DeviceList = {
  gate: "observe",
  oldAppRequests: 3,
  devices: [
    { code: "111111111111", name: "PC-ami", status: "pending", admin: false, createdAt: "2026-12-23T10:00:00Z", lastSeenAt: "2026-12-23T10:00:00Z" },
    { code: "222222222222", name: "PC-moi", status: "approved", admin: true, createdAt: "2026-12-23T10:00:00Z", lastSeenAt: "2026-12-23T10:00:00Z" },
  ],
};

describe("bandeau d'attente", () => {
  it("dit d'attendre et donne le code", async () => {
    const b = fakeBridge(null);
    b.getDeviceState.mockResolvedValue(state());
    wrap(b, <DeviceBanner onApproved={() => {}} />);
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("attend l'approbation");
    expect(banner).toHaveTextContent("abcdef012345");
  });

  it("prévient quand l'accès arrive", async () => {
    const b = fakeBridge(null);
    b.getDeviceState.mockResolvedValueOnce(state()).mockResolvedValue(state({ status: "approved" }));
    const approved = vi.fn();
    wrap(b, <DeviceBanner onApproved={approved} />);
    await userEvent.click(await screen.findByRole("button", { name: "Vérifier maintenant" }));
    await vi.waitFor(() => expect(approved).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([state({ gate: "off", status: null }), state({ gate: "observe" }), state({ status: "approved" })])("rien tant que rien n'est bloqué (%o)", async (s) => {
    const b = fakeBridge(null);
    b.getDeviceState.mockResolvedValue(s);
    wrap(b, <DeviceBanner onApproved={() => {}} />);
    await vi.waitFor(() => expect(b.getDeviceState).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("appareils dans les réglages", () => {
  it("l'administrateur approuve, et ne peut pas se révoquer", async () => {
    const b = fakeBridge(null);
    b.getDeviceState.mockResolvedValue(state({ gate: "observe", status: "approved", admin: true }));
    b.getDevices.mockResolvedValue(list);
    b.setDeviceApproval.mockResolvedValue(list);
    wrap(b, <DevicesPanel />);
    const rows = within(await screen.findByRole("list", { name: "Appareils" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[1]!).queryByRole("button")).toBeNull();
    await userEvent.click(within(rows[0]!).getByRole("button", { name: "Approuver PC-ami" }));
    expect(b.setDeviceApproval).toHaveBeenCalledWith("111111111111", true);
    expect(screen.getByText(/3 demandes d'applis trop anciennes/)).toBeInTheDocument();
  });

  it("un autre appareil ne voit que son code", async () => {
    const b = fakeBridge(null);
    b.getDeviceState.mockResolvedValue(state({ gate: "observe" }));
    wrap(b, <DevicesPanel />);
    expect(await screen.findByText(/abcdef012345/)).toBeInTheDocument();
    expect(b.getDevices).not.toHaveBeenCalled();
  });
});
