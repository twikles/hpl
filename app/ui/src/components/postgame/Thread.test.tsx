import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ME_PUUID, sampleCatalog, sampleHistory, sampleTimeline } from "../../fixtures";
import type { MatchTimeline } from "../../generated/MatchTimeline";
import { choose } from "../../testing";
import Thread from "./Thread";

const match = sampleHistory(0, ME_PUUID).matches[0]!;
const me = match.participants.findIndex((p) => p.puuid === ME_PUUID);
const foe = match.participants.findIndex((p) => p.teamId !== match.participants[me]!.teamId && p.role === match.participants[me]!.role);
const ally = me === 1 ? 2 : 1;

const data = (): MatchTimeline => ({
  ...sampleTimeline(),
  gold: Array.from({ length: 10 }, (_, i) => Array.from({ length: 21 }, (_, m) => m * (match.participants[i]!.teamId === match.participants[me]!.teamId ? 420 : 400))),
  cs: Array.from({ length: 10 }, () => Array.from({ length: 21 }, (_, m) => m * 7)),
  events: {
    kills: [
      { atMs: 370_000, killer: foe, victim: me, assists: [], x: 5000, y: 10000 },
      { atMs: 700_000, killer: me, victim: foe, assists: [], x: 7400, y: 7400 },
    ],
    objectives: [{ atMs: 900_000, kind: "dragon", teamId: match.participants[me]!.teamId, players: [ally], x: 9800, y: 4400 }],
    wards: Array.from({ length: 10 }, () => []),
    // Les dix au même point : le cas le plus serré.
    positions: Array.from({ length: 10 }, () => Array.from({ length: 21 }, (): [number, number] => [7400, 7400])),
  },
});

const show = (timeline = data()) => render(<Thread match={match} puuid={ME_PUUID} data={timeline} catalog={sampleCatalog()} />);
const plain = (el: HTMLElement) => el.textContent!.replace(/\s/g, " ");
const slider = () => screen.getByRole("slider", { name: "Temps de la partie" });
const map = () => screen.getByRole("group", { name: /^Carte/ });
const pins = () => within(map()).queryAllByRole("button", { name: /^Suivre/ });
const spot = (el: HTMLElement) => /translate\(([\d.]+)%, ([\d.]+)%\)/.exec(el.parentElement!.style.transform)!.slice(1).map(Number);
const toMinute = (m: number) => fireEvent.change(slider(), { target: { value: String(m) } });

afterEach(() => vi.useRealTimers());

describe("relecture sur la carte", () => {
  it("dit le temps choisi, l'écart d'or et les dix champions sans recouvrement", () => {
    show();
    toMinute(3);
    expect(slider()).toHaveAttribute("aria-valuetext", "3:00, écart d'or +300");
    expect(pins()).toHaveLength(10);
    const spots = pins().map(spot);
    for (let i = 0; i < 10; i += 1) for (let j = i + 1; j < 10; j += 1) expect(Math.hypot(spots[i]![0]! - spots[j]![0]!, spots[i]![1]! - spots[j]![1]!)).toBeGreaterThanOrEqual(6.4);
    expect(screen.getByText("À 3:00, positions à la minute près. Éliminations de la dernière minute : 0.")).toBeInTheDocument();
  });

  it("suit moi par défaut, le vis-à-vis ou n'importe quel joueur, avec son face à face", async () => {
    show();
    toMinute(12);
    expect(screen.getByRole("button", { name: "Moi" })).toHaveAttribute("aria-pressed", "true");
    const table = screen.getByRole("table", { name: "Face à face à cet instant" });
    expect(plain(within(table).getByRole("row", { name: /^Or/ }))).toContain("5,0 k");
    expect(within(table).getByRole("row", { name: /^CS/ }).textContent).toContain("84");
    await userEvent.click(screen.getByRole("button", { name: "Vis-à-vis" }));
    expect(pins().find((p) => p.getAttribute("aria-pressed") === "true")).toHaveClass("enemy");
    await userEvent.click(screen.getByRole("button", { name: "Joueurs" }));
    const teams = screen.getAllByRole("list", { name: /équipe/i });
    expect(teams.map((l) => within(l).getAllByRole("button").length)).toEqual([5, 5]);
  });

  it("montre le fil de la dernière minute et le trait tueur vers victime", async () => {
    const { container } = show();
    toMinute(12);
    await userEvent.click(screen.getByRole("button", { name: "Événements" }));
    expect(screen.getByRole("region", { name: "Événements" }).textContent).toMatch(/élimine/);
    expect(container.querySelectorAll(".pg-cross")).toHaveLength(1);
    expect(container.querySelectorAll(".pg-shot")).toHaveLength(1);
  });

  it("les couches montrent mes morts, le parcours, les combats et les objectifs, avec une phrase", async () => {
    const { container } = show();
    const layer = screen.getByRole("combobox", { name: "Sur la carte" });
    choose(layer, "Mes morts");
    expect(screen.getByText("Les lieux de tes morts dans la partie : 1.")).toBeInTheDocument();
    expect(pins()).toHaveLength(0);
    expect(container.querySelectorAll(".pg-spot")).toHaveLength(1);
    choose(layer, "Le parcours");
    expect(pins()).toHaveLength(1);
    choose(layer, "Où ça s'est battu");
    expect(container.querySelectorAll(".pg-spot")).toHaveLength(2);
    choose(layer, "Objectifs");
    expect(screen.getByText("Les objectifs pris dans la partie : 1.")).toBeInTheDocument();
    expect(container.querySelectorAll(".pg-pit")).toHaveLength(1);
  });

  it("au clavier : flèches, chiffres des moments et espace ; la lecture s'arrête à la fin", () => {
    vi.useFakeTimers();
    show();
    const root = screen.getByRole("group", { name: "Relecture de la partie" });
    fireEvent.keyDown(root, { key: "1" });
    expect(slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("6:10"));
    fireEvent.keyDown(root, { key: "ArrowRight" });
    expect(slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("7:00"));
    fireEvent.keyDown(root, { key: "ArrowLeft" });
    expect(slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("6:00"));
    fireEvent.click(screen.getByRole("button", { name: "×4" }));
    fireEvent.keyDown(root, { key: " " });
    expect(screen.getByRole("button", { name: "Pause" })).toHaveAttribute("aria-pressed", "true");
    for (let i = 0; i < 20; i += 1) act(() => vi.advanceTimersByTime(200));
    expect(slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("20:00"));
    expect(screen.getByRole("button", { name: "Lecture" })).toBeInTheDocument();
  });

  it("« À retenir » mène à l'instant sur la carte, avec la couche de tout le monde", async () => {
    const game = data();
    game.events!.kills.push({ atMs: 1_100_000, killer: foe, victim: me, assists: [], x: 7400, y: 7400 }, { atMs: 800_000, killer: foe, victim: me, assists: [], x: 7400, y: 7400 });
    show(game);
    const review = screen.getByRole("list", { name: "À retenir de la partie" });
    expect(within(review).getByText("3 morts sans balise récente : pose-en une avant d'avancer.")).toBeInTheDocument();
    choose(screen.getByRole("combobox", { name: "Sur la carte" }), "Mes morts");
    await userEvent.click(within(review).getByRole("button", { name: /^Voir à 6:10/ }));
    expect(slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("6:10"));
    expect(pins()).toHaveLength(10);
  });

  it("la liste des couches est celle de l'application, et ses flèches ne déplacent pas le temps", () => {
    show();
    toMinute(12);
    const layer = screen.getByRole("combobox", { name: "Sur la carte" });
    expect(layer).toHaveClass("sel-button");
    const at = slider().getAttribute("aria-valuetext");
    fireEvent.keyDown(layer, { key: "ArrowLeft" });
    fireEvent.keyDown(layer, { key: "ArrowRight" });
    expect(slider()).toHaveAttribute("aria-valuetext", at!);
  });

  it("la légende suit la couche", async () => {
    show();
    const legend = screen.getByRole("list", { name: "Légende de la carte" });
    expect(within(legend).getByText("qui a tué")).toBeInTheDocument();
    choose(screen.getByRole("combobox", { name: "Sur la carte" }), "Mes morts");
    expect(within(legend).getByText("lieu et nombre")).toBeInTheDocument();
  });

  it("espace dans la liste qui défile ne lance pas la lecture", () => {
    show();
    const pane = screen.getByRole("region", { name: "Moments" });
    expect(fireEvent.keyDown(pane, { key: " " })).toBe(true);
    expect(screen.getByRole("button", { name: "Lecture" })).toHaveAttribute("aria-pressed", "false");
  });

  it("la barre de temps s'arrête à la durée réelle de la partie", () => {
    render(<Thread match={{ ...match, durationS: 1170 }} puuid={ME_PUUID} data={data()} catalog={sampleCatalog()} />);
    toMinute(20);
    expect(slider()).toHaveAttribute("aria-valuetext", expect.stringContaining("19:30"));
    expect(screen.getByText("19:30 / 19:30")).toBeInTheDocument();
  });

  it("la carte s'agrandit à la demande", async () => {
    const { container } = show();
    await userEvent.click(screen.getByRole("button", { name: "Agrandir la carte" }));
    expect(container.querySelector(".pg-replay")).toHaveClass("big");
    expect(screen.getByRole("button", { name: "Réduire la carte" })).toHaveAttribute("aria-pressed", "true");
  });
});
