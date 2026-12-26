import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { BridgeContext } from "../bridge";
import { sampleProfile, sampleState } from "../fixtures";
import type { PlayerView } from "../player";
import { fakeBridge } from "../testing";
import Profile from "./Profile";

type Props = Parameters<typeof Profile>[0];
function Host(props: Omit<Props, "view" | "onView">) {
  const [view, setView] = useState<string | null>(null);
  return <Profile {...props} view={view} onView={setView} />;
}

describe("Profil : onglet Progrès", () => {
  it("s'ouvre depuis l'en-tête et se referme", async () => {
    const profile = sampleProfile();
    const player = { profile, status: "ready", me: null, friend: { gameName: profile.gameName, tagLine: profile.tagLine }, error: "", reload: () => {} } as unknown as PlayerView;
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState())}>
        <Host player={player} catalog={null} onSearch={() => {}} onBack={() => {}} onNavigate={() => {}} onMatch={() => {}} />
      </BridgeContext.Provider>,
    );
    const lens = screen.getByRole("button", { name: "Progrès" });
    await userEvent.click(lens);
    expect(lens).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("group", { name: "Comparaison" })).toBeInTheDocument();
    await userEvent.click(lens);
    expect(screen.queryByRole("group", { name: "Comparaison" })).not.toBeInTheDocument();
  });
});
