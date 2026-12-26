import { describe, expect, it } from "vitest";
import { back, canBack, canForward, current, drop, forward, HISTORY_MAX, push, start, type NavEntry } from "./nav-history";

const at = (tab: NavEntry["tab"], over: Partial<NavEntry> = {}): NavEntry => ({ tab, championId: null, friend: null, ...over });

describe("historique de navigation", () => {
  it("goes back and forward through pushed screens", () => {
    let h = start(at("home"));
    expect([canBack(h), canForward(h)]).toEqual([false, false]);
    h = push(push(h, at("tierlist")), at("champion", { championId: 103 }));
    h = back(h);
    expect(current(h).tab).toBe("tierlist");
    h = back(h);
    expect(current(h).tab).toBe("home");
    expect([canBack(h), canForward(h)]).toEqual([false, true]);
    h = forward(forward(h));
    expect(current(h)).toEqual(at("champion", { championId: 103 }));
  });

  it("oublie un écran disparu : ni avant, ni arrière, ni doublon", () => {
    let h = start(at("home"));
    for (const e of [at("selection"), at("home"), at("tierlist"), at("selection"), at("history")]) h = push(h, e);
    h = drop(back(h), "selection");
    expect(h.entries.map((e) => e.tab)).toEqual(["home", "tierlist", "history"]);
    expect(current(h).tab).toBe("tierlist");
    expect(current(drop(start(at("selection")), "selection")).tab).toBe("home");
  });

  it("ignores a push of the screen already shown (Riot ID case included)", () => {
    const h = push(start(at("home")), at("profile", { friend: { gameName: "Ami", tagLine: "EUW" } }));
    expect(push(h, at("profile", { friend: { gameName: "ami", tagLine: "euw" } }))).toBe(h);
  });

  it("tells two champions and two players apart", () => {
    let h = push(start(at("champion", { championId: 1 })), at("champion", { championId: 2 }));
    expect(h.entries).toHaveLength(2);
    h = push(push(h, at("profile", { friend: { gameName: "Aaa", tagLine: "EUW" } })), at("profile", { friend: { gameName: "Bbb", tagLine: "EUW" } }));
    expect(h.entries).toHaveLength(4);
  });

  it("drops the forward entries after a new navigation", () => {
    let h = push(push(start(at("home")), at("tierlist")), at("ladder"));
    h = push(back(h), at("settings"));
    expect(h.entries.map((e) => e.tab)).toEqual(["home", "tierlist", "settings"]);
    expect(canForward(h)).toBe(false);
  });

  it("stays in bounds and keeps at most HISTORY_MAX entries", () => {
    let h = start(at("home"));
    expect(back(h)).toBe(h);
    expect(forward(h)).toBe(h);
    for (let i = 1; i <= HISTORY_MAX + 10; i++) h = push(h, at("champion", { championId: i }));
    expect(h.entries).toHaveLength(HISTORY_MAX);
    expect(current(h).championId).toBe(HISTORY_MAX + 10);
  });
});
