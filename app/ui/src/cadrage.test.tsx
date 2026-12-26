// Cadrage : cadre vertical -> visuel de chargement (portrait), cadre large -> splash centrée.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import { centeredOf, portraitOf } from "./components/home/dash/dash-data";
import BanAdvice from "./components/selection/BanAdvice";
import PickCard from "./components/selection/PickCard";
import { sampleCatalog, sampleDraft, sampleSettings, sampleState } from "./fixtures";
import { fakeBridge } from "./testing";
import screens from "./scene/screens.css?raw";
import css from "./theme-source";

const art = "https://ddragon.leagueoflegends.com/cdn/img/champion";

describe("cadrage des champions", () => {
  it("l'adresse du visuel dépend du cadre, avec la casse particulière de Fiddlesticks", () => {
    expect(portraitOf(sampleCatalog(), 103, "")).toBe(`${art}/loading/Ahri_0.jpg`);
    expect(centeredOf(sampleCatalog(), 103, "")).toBe(`${art}/centered/Ahri_0.jpg`);
    expect(centeredOf({ ...sampleCatalog(), championImages: {} }, 9, "Fiddlesticks")).toBe(`${art}/centered/FiddleSticks_0.jpg`);
    expect(portraitOf(null, 9, "")).toBeNull();
  });

  it("ban, carte haute : portrait ; choix et contres, carte large : splash centrée", async () => {
    const { unmount } = render(<PickCard championId={103} name="Ahri" catalog={sampleCatalog()} value="" detail="" onClick={() => {}} />);
    expect(document.querySelector("img")).toHaveAttribute("src", `${art}/centered/Ahri_0.jpg`);
    unmount();
    const draft = sampleDraft({ allies: [], enemies: [], bans: [], allyBans: [], enemyBans: [] });
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState(), sampleSettings())}>
        <BanAdvice draft={draft} catalog={sampleCatalog()} lane="mid" tier={null} max={null} banList={[103, 222]} query="" onOpen={() => {}} />
      </BridgeContext.Provider>,
    );
    const list = await screen.findByRole("list", { name: "Bans proposés" });
    expect(list.querySelector("img")).toHaveAttribute("src", `${art}/loading/Ahri_0.jpg`);
  });

  it("bandes d'équipe, plus larges que hautes : splash centrée", async () => {
    render(
      <BridgeContext.Provider value={fakeBridge(sampleState({ draft: sampleDraft() }), sampleSettings())}>
        <App initialTab="selection" />
      </BridgeContext.Provider>,
    );
    const team = await screen.findByRole("list", { name: "Ton équipe" });
    await within(team).findAllByRole("listitem");
    const sources = await screen.findByRole("list", { name: "Ton équipe" }).then((l) => [...l.querySelectorAll("li > img")].map((i) => i.getAttribute("src")!));
    expect(sources.length).toBeGreaterThan(0);
    for (const src of sources) expect(src).toContain("/champion/centered/");
  });

  it("le point de cadrage reste en haut des portraits", () => {
    const line = (selector: string) => css.split("\n").filter((l) => l.startsWith(`${selector} {`)).join("");
    expect(line(".sx-card:not(.blank) > img")).toContain("object-position: center 20%");
    expect(screens).toMatch(/\n\.pk-bans img \{ object-position: 50% 0; \}/);
  });
});
