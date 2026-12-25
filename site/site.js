"use strict";
// Menu mobile : se ferme au choix d'un lien, avec Échap ou en touchant ailleurs.
const menu = document.querySelector(".menu");
menu.addEventListener("click", (e) => e.target.closest("a") && (menu.open = false));
document.addEventListener("click", (e) => menu.contains(e.target) || (menu.open = false));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !menu.open) return;
  menu.open = false;
  menu.querySelector("summary").focus();
});

// Menu : signale la section en cours de lecture.
const sections = [...document.querySelectorAll(".sec")];
if (sections.length) {
  const links = document.querySelectorAll('header nav a[href^="#"]');
  const seen = new Set();
  const spy = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? seen.add(e.target) : seen.delete(e.target);
    const now = sections.find((s) => seen.has(s));
    for (const a of links) {
      if (now && a.hash === "#" + now.id) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    }
  }, { rootMargin: "-35% 0px -64% 0px" });
  sections.forEach((s) => spy.observe(s));
}

// Démo : trente vraies secondes, lancées au bouton. L'import arrive à 0:24.
const demo = document.querySelector("[data-demo]");
if (demo) {
  const button = demo.querySelector("button");
  const label = button.querySelector("span");
  const status = demo.querySelector(".status");
  const texts = demo.dataset.status.split("|");
  const bar = demo.querySelector(".app-clock s");
  const after = demo.querySelector(".after");
  let timer = 0;
  let end = 0;

  // La seconde capture n'est chargée que si la démo sert.
  const load = () => {
    for (const el of after.querySelectorAll("[data-srcset],[data-src]")) {
      if (el.dataset.srcset) el.srcset = el.dataset.srcset;
      if (el.dataset.src) el.src = el.dataset.src;
      delete el.dataset.srcset;
      delete el.dataset.src;
    }
  };
  const running = (on) => demo.classList.toggle("running", on);
  const say = (text) => status.textContent !== text && (status.textContent = text);
  const show = (left) => {
    for (const el of demo.querySelectorAll("[data-clock]")) el.textContent = "0:" + String(left).padStart(2, "0");
    bar.style.transform = `scaleX(${left / 30})`;
    demo.classList.toggle("imported", left <= 24);
  };
  const stop = (text, next) => {
    clearInterval(timer);
    timer = 0;
    running(false);
    say(text);
    label.textContent = next;
  };
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    show(left);
    if (left === 0) stop(texts[3], demo.dataset.again);
    else say(texts[left <= 24 ? 2 : 1]);
  };
  button.addEventListener("pointerenter", load, { once: true });
  button.addEventListener("focus", load, { once: true });
  button.addEventListener("click", () => {
    load();
    if (timer) {
      show(30);
      return stop(texts[0], demo.dataset.play);
    }
    end = Date.now() + 30000;
    label.textContent = demo.dataset.stop;
    timer = setInterval(tick, 200);
    running(true);
    tick();
  });
  say(texts[0]);
  button.hidden = false;
}
