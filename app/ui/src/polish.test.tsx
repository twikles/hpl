import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import GameIcon from "./components/GameIcon";
import { sampleLabels, sampleState } from "./fixtures";
import { splashUrl } from "./format";
import type { AppState } from "./generated/AppState";
import { fakeBridge } from "./testing";

function renderApp(state: AppState) {
  const bridge = fakeBridge(state);
  const r = render(
    <BridgeContext.Provider value={bridge}>
      <App initialTab="selection" />
    </BridgeContext.Provider>,
  );
  return { bridge, ...r };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("icônes Data Dragon", () => {
  it("falls back when the icon is missing or fails to load", () => {
    const { container, rerender } = render(<GameIcon src={undefined} fallback={<span>AD</span>} />);
    expect(screen.getByText("AD")).toBeInTheDocument();
    rerender(<GameIcon src="https://ddragon.leagueoflegends.com/x.png" fallback={<span>AD</span>} />);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("src", "https://ddragon.leagueoflegends.com/x.png");
    expect(screen.queryByText("AD")).not.toBeInTheDocument();
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("AD")).toBeInTheDocument();
  });

  it("shows rune, item and spell icons from the labels, initials without them", () => {
    const { container, unmount } = renderApp(sampleState());
    const runes = screen.getByRole("region", { name: "Runes" });
    expect(runes.querySelector(`img[src="${sampleLabels().runeIcons[8112]}"]`)).not.toBeNull();
    const build = screen.getByRole("region", { name: "Sorts et objets" });
    expect(build.querySelector(`img[src="${sampleLabels().itemIcons[6655]}"]`)).not.toBeNull();
    expect(build.querySelector(`img[src="${sampleLabels().spellIcons[4]}"]`)).not.toBeNull();
    expect(container.querySelector(".backdrop img")).toHaveAttribute("src", sampleLabels().championSplash);
    unmount();

    const labels = { ...sampleLabels(), runeIcons: {}, itemIcons: {}, spellIcons: {} };
    renderApp(sampleState({ labels }));
    const build2 = screen.getByRole("region", { name: "Sorts et objets" });
    expect(within(build2).getByText("AD")).toBeInTheDocument(); // Anneau de Doran
    // Sans image : une pastille par rune, le nom reste lu.
    expect(screen.getByRole("region", { name: "Runes" }).querySelectorAll(".sx-rune.on .sx-dot").length).toBe(6);
  });
});

describe("chargement", () => {
  it("shows skeletons while loading and announces it", () => {
    renderApp(sampleState({ stats: null, loading: true }));
    expect(screen.getByText("Chargement des stats…")).toHaveAttribute("role", "status");
    expect(document.querySelectorAll(".skel").length).toBeGreaterThan(10);
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("the import button shows progress while importing", async () => {
    const { bridge } = renderApp(sampleState());
    let done: () => void = () => {};
    bridge.importNow.mockImplementation(() => new Promise<void>((r) => (done = r)));
    const button = screen.getByRole("button", { name: "Importer runes, sorts et objets" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector(".import-progress")).not.toBeNull();
    await act(async () => done());
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it("shows each imported part as ok or failed", () => {
    renderApp(
      sampleState({ lastImport: { atMs: Date.now(), result: { runes: "ok", spells: "error", items: "ok" } } }),
    );
    const parts = document.querySelectorAll(".part");
    expect([...parts].map((p) => p.className)).toEqual(["part ok", "part error", "part ok"]);
  });
});

describe("splash art", () => {
  it("uses the labels' splash, else derives it from the portrait", () => {
    const base = "https://ddragon.leagueoflegends.com/cdn";
    expect(splashUrl({ championImage: "", championSplash: `${base}/img/champion/splash/Ahri_0.jpg` })).toBe(
      `${base}/img/champion/splash/Ahri_0.jpg`,
    );
    expect(splashUrl({ championImage: `${base}/26.24.1/img/champion/MonkeyKing.png`, championSplash: "" })).toBe(
      `${base}/img/champion/splash/MonkeyKing_0.jpg`,
    );
    expect(splashUrl({ championImage: "", championSplash: "" })).toBeNull();
    expect(splashUrl({ championImage: "https://example.com/img/champion/Ahri.png", championSplash: "" })).toBeNull();
    expect(splashUrl(null)).toBeNull();
  });
});
