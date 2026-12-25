// The clock of the home page: scrolling runs thirty seconds of champion select.
// Without this script, or with reduced motion, the page reads as plain sections.
(() => {
  const root = document.querySelector("[data-play].draft");
  if (!root) return;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = (v) => v * v * (3 - 2 * v);
  const range = (v, a, b) => ease(clamp((v - a) / (b - a)));

  const fits = matchMedia("(prefers-reduced-motion: no-preference) and (min-height: 38rem) and (min-width: 20rem)");
  const wide = matchMedia("(min-width: 62rem)");
  const stage = $(".stage", root), cam = $(".cam", root), world = $(".world", root), ink = $(".ink", root);
  const zero = $(".zero", root), shotA = $(".shot-a", root), play = $("button[data-play]", root);
  const drain = $(".drain i"), again = $(".again");
  const SECONDS = 30, CLOCK_END = 0.74;

  // Same ink, printed on the lavender: the edge between both copies is the time left.
  const field = document.createElement("div");
  field.className = "field";
  field.setAttribute("aria-hidden", "true");
  field.inert = true;
  const copy = ink.cloneNode(true);
  field.append(copy);

  const beats = $$(".beat", ink), twins = $$(".beat", copy);
  const digits = [$(".digits", ink), $(".digits", copy)];
  const spans = digits.map((d) => $("span", d));
  const clocks = [...$$("[data-clock]", root), $("[data-clock]", copy)];
  const track = $(".app-clock s", root);

  // Hover, focus and the running state of a button show on both copies.
  $$("a,button", ink).forEach((el, i) => {
    const twin = $$("a,button", copy)[i];
    el.addEventListener("pointerenter", () => twin.classList.add("is-hot"));
    el.addEventListener("pointerleave", () => twin.classList.remove("is-hot"));
    el.addEventListener("focus", () => {
      if (el.matches(":focus-visible")) { twin.classList.add("is-focus"); if (live && progress > 0.08) jump(0); }
    });
    el.addEventListener("blur", () => twin.classList.remove("is-focus"));
  });

  // Rectangles of the app window (1280 x 800) the camera frames, by seconds left.
  const SHOTS = [
    [30, [168, 30, 880, 770]],
    [26, [168, 30, 880, 770]],
    [23, [160, 40, 600, 330]],
    [19, [690, 40, 600, 330]],
    [16, [440, 268, 500, 460]],
    [12, [440, 268, 500, 460]],
    [9, [478, 262, 300, 200]],
    [5.8, [478, 262, 300, 200]],
    [4.2, [960, 262, 320, 340]],
    [0, [960, 262, 320, 340]],
  ];
  const IMPORT_AT = 6.8;
  // [appears, settled, leaving, gone] in seconds left.
  const WINDOWS = [[99, 98, 26, 25], [24.9, 23.9, 18.4, 17.5], [17.4, 16.4, 10.4, 9.5], [9.4, 8.4, 0.9, 0.2]];

  let live = false, target = 0, progress = 0, frame = 0, playing = 0, edge = 1, camW = 0, camH = 0;
  const bar = () => stage.offsetTop - root.offsetTop;

  function aim(t) {
    let i = SHOTS.findIndex(([s], k) => k + 1 >= SHOTS.length || t >= SHOTS[k + 1][0]);
    i = Math.min(i, SHOTS.length - 2);
    const [a, from] = SHOTS[i], [b, to] = SHOTS[i + 1];
    const k = ease(clamp((a - t) / (a - b)));
    const fit = ([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2, s: Math.min(camW / w, camH / h) });
    const p = fit(from), q = fit(to);
    const s = Math.exp(Math.log(p.s) + (Math.log(q.s) - Math.log(p.s)) * k);
    return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, s };
  }

  function show(els, i, o, y) {
    for (const el of els) { el.style.opacity = o; el.style.transform = `translateY(${y}px)`; }
    if (els[0] === beats[i]) els[0].style.pointerEvents = o > 0.5 ? "" : "none";
  }

  function draw() {
    const t = SECONDS * (1 - clamp(progress / CLOCK_END));
    const label = `0:${String(Math.ceil(t)).padStart(2, "0")}`;
    if (clocks[0].textContent !== label) clocks.forEach((c) => (c.textContent = label));
    track.style.transform = `scaleX(${t / SECONDS})`;

    // The width axis of the typeface follows the time, then lets go at zero.
    const end = range(progress, CLOCK_END - 0.012, CLOCK_END + 0.03);
    const width = wide.matches ? 60 + 85 * (t / SECONDS) + 70 * end : 60 + 50 * (t / SECONDS) + 50 * end;
    spans.forEach((s) => (s.style.fontVariationSettings = `"wdth" ${width.toFixed(1)}, "wght" 900`));

    // Edge: from the opening composition down to nothing.
    const left = t / SECONDS;
    const first = wide.matches ? 0.6 : 0.66;
    edge = left * (first + 0.12) - 0.12;
    const e = edge * 100, o = 9;
    field.style.clipPath = wide.matches
      ? `polygon(0 0, ${e + o}% 0, ${e - o}% 100%, 0 100%)`
      : `polygon(0 ${100 - e + o / 2}%, 100% ${100 - e - o / 2}%, 100% 100%, 0 100%)`;
    field.style.visibility = edge <= -0.11 ? "hidden" : "";

    const c = aim(t);
    world.style.transform = `translate(${camW / 2 - c.x * c.s}px, ${camH / 2 - c.y * c.s}px) scale(${c.s})`;
    shotA.style.opacity = clamp((t - IMPORT_AT) / 0.5);
    cam.style.opacity = 1 - range(progress, CLOCK_END - 0.008, CLOCK_END + 0.012);

    WINDOWS.forEach(([a, b, x, y], i) => {
      const inn = a > 90 ? 1 : 1 - range(t, b, a), out = range(t, y, x);
      show([beats[i], twins[i]], i, Math.min(inn, out), (1 - inn) * 28 - (1 - out) * 28);
    });

    // Through the last zero, into the game.
    const zoom = range(progress, CLOCK_END + 0.03, 0.9);
    const last = digits[0];
    last.style.transform = "";
    if (zoom) {
      const node = spans[0].firstChild, r = document.createRange();
      r.setStart(node, 3); r.setEnd(node, 4);
      const g = r.getBoundingClientRect(), d = last.getBoundingClientRect(), v = stage.getBoundingClientRect();
      const x = g.left + g.width / 2, y = d.top + d.height / 2, k = ease(clamp(zoom * 1.6));
      last.style.transformOrigin = `${x - d.left}px ${y - d.top}px`;
      last.style.transform = `translate(${(v.left + v.width / 2 - x) * k}px, ${(v.top + v.height / 2 - y) * k}px) scale(${Math.pow(46, zoom)})`;
    }
    last.style.opacity = zoom >= 1 ? 0 : 1;
    const z = range(progress, 0.85, 0.92);
    zero.style.opacity = z;
    zero.style.transform = `scale(${0.86 + 0.14 * z})`;
  }

  function measure() {
    camW = cam.clientWidth; camH = cam.clientHeight;
    read(); progress = target;
    if (live) draw();
    line();
  }
  function read() {
    const span = root.offsetHeight - stage.offsetHeight;
    target = live ? clamp((scrollY - (root.offsetTop - parseFloat(getComputedStyle(stage).top || 0))) / span) : 0;
  }
  function line() {
    // The bar under the menu drains with the clock and fills again at the end of the page.
    const refill = clamp((innerHeight - again.getBoundingClientRect().top) / Math.min(innerHeight, again.offsetHeight));
    const left = live ? 1 - clamp(progress / CLOCK_END) : 1;
    drain.style.transform = `scaleX(${Math.max(left, refill)})`;
    if (live) again.style.setProperty("--fill", ease(refill).toFixed(4));
  }
  function tick() {
    frame = 0;
    const gap = target - progress;
    progress = Math.abs(gap) < 0.0004 || playing ? target : progress + gap * 0.22;
    draw(); line();
    if (progress !== target) frame = requestAnimationFrame(tick);
  }
  addEventListener("scroll", () => {
    if (live) { read(); frame ||= requestAnimationFrame(tick); } else line();
    count();
  }, { passive: true });

  const jump = (p) => scrollTo({ top: root.offsetTop + p * (root.offsetHeight - stage.offsetHeight), behavior: "instant" });

  // Thirty real seconds, stopped by any gesture.
  const label = (text) => [play, $("button[data-play]", copy)].forEach((b) => ($("span", b).textContent = text));
  function stop() { cancelAnimationFrame(playing); playing = 0; label(root.dataset.play); }
  play.addEventListener("click", (e) => {
    e.stopPropagation();
    if (playing) return stop();
    const t0 = performance.now(), from = progress > 0.05 ? 0 : progress;
    label(root.dataset.stop);
    const run = (now) => {
      const s = (now - t0) / 1000;
      const p = s <= SECONDS ? from + (CLOCK_END - from) * (s / SECONDS) : CLOCK_END + (s - SECONDS) * 0.075;
      if (p >= 1) return stop();
      jump(p);
      playing = requestAnimationFrame(run);
    };
    playing = requestAnimationFrame(run);
  });
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach((n) =>
    addEventListener(n, (e) => {
      const own = play.contains(e.target) && (n !== "keydown" || e.key === "Enter" || e.key === " ");
      if (playing && !own) stop();
    }, { passive: true }));

  // The recap was a 25-minute game: its clock runs up as it comes in.
  const up = $("[data-up]"), total = 25 * 60;
  function count() {
    if (!live) { up.textContent = "25:00"; return; }
    const r = up.getBoundingClientRect();
    const k = ease(clamp((innerHeight - r.top) / (innerHeight * 0.62)));
    const s = Math.round(total * k);
    up.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function setup() {
    const on = fits.matches;
    if (on !== live) {
      live = on;
      document.documentElement.classList.toggle("live", on);
      play.hidden = !on; $("button[data-play]", copy).hidden = !on;
      if (on) stage.append(field); else {
        field.remove(); stop();
        $$("[style]", root).forEach((el) => el.removeAttribute("style"));
        again.removeAttribute("style"); clocks.forEach((c) => (c.textContent = "0:30"));
      }
    }
    measure(); count();
  }
  fits.addEventListener("change", setup);
  wide.addEventListener("change", setup);
  addEventListener("resize", setup);
  setup();
  // The page is taller once the clock is set up: go back to the linked section.
  if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  document.fonts?.ready.then(setup);

  // On a wide screen the panel sits beside the list: one entry always stays open.
  $$(".index summary").forEach((s) => s.addEventListener("click", (e) => {
    if (wide.matches && s.parentElement.open) e.preventDefault();
  }));
})();
