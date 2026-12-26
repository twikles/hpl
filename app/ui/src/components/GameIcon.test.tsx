import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import GameIcon from "./GameIcon";

const tick = () => new Promise((r) => setTimeout(r, 300));

describe("GameIcon", () => {
  it("une image en cache, chargée avant les effets différés, reste visible", async () => {
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const box = document.body.appendChild(document.createElement("div"));
    // L'évènement `load` part dès que l'image est dans la page, comme pour une image déjà en cache.
    const seen = new MutationObserver(() => box.querySelector("img")?.dispatchEvent(new Event("load")));
    seen.observe(box, { childList: true, subtree: true });
    const root = createRoot(box);
    root.render(<GameIcon src="https://ddragon.leagueoflegends.com/x.png" fallback="?" />);
    await tick();
    expect(box.querySelector("img")).toHaveAttribute("data-ready");
    seen.disconnect();
    root.unmount();
    box.remove();
    env.IS_REACT_ACT_ENVIRONMENT = before;
  });
});
