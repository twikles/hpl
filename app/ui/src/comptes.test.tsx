import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AccountsContext, type Accounts } from "./account";
import { BridgeContext } from "./bridge";
import MyAccounts from "./components/profile/MyAccounts";
import { sampleProfile, sampleSettings, sampleState } from "./fixtures";
import type { LinkedAccount } from "./generated/LinkedAccount";
import { fakeBridge } from "./testing";

const account = (gameName: string): LinkedAccount => ({ riotId: { gameName, tagLine: "EUW" }, puuid: `puuid-${gameName}`, region: "euw1", profileIconId: 1, summonerLevel: 30, lastUsedMs: 0, origin: "manual" });
const accounts = (names: string[]) => ({ state: { accounts: names.map(account), active: null } }) as unknown as Accounts;

describe("tous mes comptes", () => {
  const show = (names: string[]) => {
    const bridge = fakeBridge(sampleState(), sampleSettings());
    bridge.getProfile.mockImplementation((gameName) => Promise.resolve(sampleProfile({ gameName, recent: { games: 20, wins: gameName === "Lavande" ? 12 : 8 } })));
    render(
      <BridgeContext.Provider value={bridge}>
        <AccountsContext.Provider value={accounts(names)}>
          <MyAccounts />
        </AccountsContext.Provider>
      </BridgeContext.Provider>,
    );
    return bridge;
  };

  it("un seul compte : pas de carte", () => {
    show(["Lavande"]);
    expect(screen.queryByRole("region", { name: "Tous mes comptes" })).toBeNull();
  });

  it("aucun appel sans le demander, puis rang de chacun et total", async () => {
    const bridge = show(["Lavande", "Pivoine"]);
    expect(bridge.getProfile).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Charger mes comptes" }));
    const total = await screen.findByRole("row", { name: /Total/ });
    expect(total).toHaveTextContent("40");
    expect(total).toHaveTextContent(/50\s%/);
    expect(screen.getByRole("row", { name: /Pivoine#EUW/ })).toHaveTextContent(/Émeraude II/);
  });
});
