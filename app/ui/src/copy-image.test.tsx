import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { BridgeContext } from "./bridge";
import CopyImage from "./components/CopyImage";
import { sampleState, sampleStats } from "./fixtures";
import { fakeBridge } from "./testing";

const written: string[] = [];
const write = vi.fn(async (items: { data: Record<string, Promise<Blob>> }[]) => void (await items[0]!.data["image/png"]));
const realContext = HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  written.length = 0;
  write.mockClear();
  const ctx = { fillRect: () => {}, fillText: (text: string) => written.push(text), drawImage: () => {}, measureText: () => ({ width: 0 }) };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  HTMLCanvasElement.prototype.toBlob = function (done) {
    done(new Blob(["png"], { type: "image/png" }));
  };
  vi.stubGlobal(
    "ClipboardItem",
    class {
      constructor(public data: Record<string, unknown>) {}
    },
  );
});
afterEach(() => {
  HTMLCanvasElement.prototype.getContext = realContext;
  vi.unstubAllGlobals();
});

const card = () => ({ title: "Ahri", subtitle: "Victoire · 31:00", rows: [["KDA", "9 / 3 / 8"]] as [string, string][] });
const press = async () => {
  const user = userEvent.setup();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
  render(<CopyImage card={card} />);
  await user.click(screen.getByRole("button", { name: "Copier en image" }));
};

describe("copier en image", () => {
  it("dessine la carte et la met dans le presse-papiers", async () => {
    await press();
    expect(await screen.findByRole("button", { name: "Image copiée" })).toBeInTheDocument();
    expect(written).toEqual(expect.arrayContaining(["Ahri", "Victoire · 31:00", "KDA", "9 / 3 / 8", "HPL"]));
  });

  it("montre qu'elle travaille, et un double clic ne copie qu'une fois", async () => {
    let finish!: () => void;
    write.mockImplementationOnce(() => new Promise<undefined>((ok) => (finish = () => ok(undefined))));
    await press();
    const button = screen.getByRole("button", { name: "Copier en image" });
    expect(button).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button);
    expect(write).toHaveBeenCalledTimes(1);
    finish();
    expect(await screen.findByRole("button", { name: "Image copiée" })).not.toHaveAttribute("aria-busy");
  });

  it("le dit quand le presse-papiers refuse", async () => {
    write.mockRejectedValueOnce(new Error("refus"));
    await press();
    expect(await screen.findByRole("button", { name: "Copie impossible" })).toBeInTheDocument();
  });
});

describe("les trois écrans la proposent", () => {
  const app = (tab: "recap" | "home" | "tierlist") => {
    const bridge = fakeBridge(sampleState({ lcu: "connected", phase: "idle", selection: null, stats: null }));
    bridge.getChampionStats.mockImplementation((_id, role) => Promise.resolve({ ...sampleStats(), role: role! } as never));
    render(
      <BridgeContext.Provider value={bridge}>
        <App initialTab={tab} />
      </BridgeContext.Provider>,
    );
  };
  const button = () => screen.findByRole("button", { name: "Copier en image" });

  it("récap", async () => {
    app("recap");
    expect(await button()).toBeInTheDocument();
  });

  it("profil", async () => {
    app("home");
    await userEvent.click(await within(screen.getByRole("navigation", { name: "Navigation" })).findByRole("button", { name: /^Ouvrir le profil de/ }));
    expect(await button()).toBeInTheDocument();
  });

  it("build de la fiche champion", async () => {
    app("tierlist");
    await userEvent.click((await screen.findAllByRole("button", { name: /Ahri/ }))[0]!);
    expect(await button()).toBeInTheDocument();
  });
});
