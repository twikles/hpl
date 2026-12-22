import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsContext, type Accounts } from "../../account";
import { BridgeContext } from "../../bridge";
import { sampleProfile } from "../../fixtures";
import { fakeBridge, sampleAccount, type FakeBridge } from "../../testing";
import FriendActions from "./FriendActions";

const ami = sampleProfile({ gameName: "Ami", tagLine: "EUW", puuid: "puuid-Ami" });
const accounts = { state: { accounts: [sampleAccount()], active: null }, unreadable: false } as unknown as Accounts;

function show(bridge: FakeBridge, profile = ami) {
  const onNavigate = vi.fn();
  render(
    <BridgeContext.Provider value={bridge}>
      <AccountsContext.Provider value={accounts}>
        <FriendActions profile={profile} onNavigate={onNavigate} />
      </AccountsContext.Provider>
    </BridgeContext.Provider>,
  );
  return onNavigate;
}

beforeEach(() => localStorage.clear());

describe("Suivre un ami", () => {
  it("ajoute puis retire depuis le profil", async () => {
    const bridge = fakeBridge(null);
    show(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Suivre Ami#EUW" }));
    expect(bridge.addFriend).toHaveBeenCalledWith("puuid-Ami", { gameName: "Ami", tagLine: "EUW" }, ami.profileIconId);
    await userEvent.click(await screen.findByRole("button", { name: "Ne plus suivre Ami#EUW" }));
    expect(bridge.removeFriend).toHaveBeenCalledWith("puuid-Ami");
    expect(await screen.findByRole("button", { name: "Suivre Ami#EUW" })).toBeInTheDocument();
  });

  it("liste pleine : message clair", async () => {
    const bridge = fakeBridge(null);
    bridge.addFriend.mockRejectedValue("full");
    show(bridge);
    await userEvent.click(await screen.findByRole("button", { name: "Suivre Ami#EUW" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("20 amis");
  });

  it("« En partie ? » ouvre la partie en cours", async () => {
    const onNavigate = show(fakeBridge(null));
    await userEvent.click(screen.getByRole("button", { name: "En partie ?" }));
    expect(onNavigate).toHaveBeenCalledWith("live");
  });

  it("rien sur mon propre compte", () => {
    const bridge = fakeBridge(null);
    show(bridge, sampleProfile());
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(bridge.listFriends).not.toHaveBeenCalled();
  });
});
