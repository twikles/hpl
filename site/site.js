"use strict";
// Site HPL : affichage seulement, rien n'est enregistré ni envoyé.
// Sans ce script, tout le contenu reste lisible et tous les liens fonctionnent.
const un = (sel, racine = document) => racine.querySelector(sel);
const tous = (sel, racine = document) => [...racine.querySelectorAll(sel)];
const calme = matchMedia("(prefers-reduced-motion: reduce)");

/** Trait sous un lien ou un onglet : il glisse de l'un à l'autre. */
const viser = (trait, cible) => {
  trait.classList.toggle("vu", Boolean(cible));
  if (!cible) return;
  const parent = trait.parentElement;
  const { paddingLeft, paddingRight } = getComputedStyle(cible);
  const { left, width } = cible.getBoundingClientRect();
  const x = left - parent.getBoundingClientRect().left + parent.scrollLeft + parseFloat(paddingLeft);
  trait.style.setProperty("--x", `${x}px`);
  trait.style.setProperty("--w", width - parseFloat(paddingLeft) - parseFloat(paddingRight));
};

/** Barre : lavande au-dessus d'un champ lavande, nuit ailleurs. */
{
  const barre = un(".barre");
  const champs = tous("[data-champ]");
  let prevu = false;
  const teinter = () => {
    prevu = false;
    const y = barre.offsetHeight / 2;
    barre.classList.toggle("posee", scrollY > 4);
    barre.classList.toggle("sur-lavande", champs.some((c) => {
      const { top, bottom } = c.getBoundingClientRect();
      return top <= y && bottom > y;
    }));
  };
  const demander = () => prevu || (prevu = true, requestAnimationFrame(teinter));
  addEventListener("scroll", demander, { passive: true });
  addEventListener("resize", demander);
  teinter();
}

/** Menu mobile : se ferme au choix d'un lien, avec Échap ou en touchant ailleurs. */
{
  const menu = un(".menu");
  menu.addEventListener("click", (e) => e.target.closest("a") && (menu.open = false));
  document.addEventListener("click", (e) => menu.contains(e.target) || (menu.open = false));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    un("summary", menu).focus();
  });
}

/** Signale dans une liste de liens la section en cours de lecture. */
const suivre = (sections, liens, marge, ensuite = () => {}) => {
  if (!sections.length) return;
  const vues = new Set();
  const veille = new IntersectionObserver((entrees) => {
    for (const e of entrees) e.isIntersecting ? vues.add(e.target) : vues.delete(e.target);
    const ici = sections.find((s) => vues.has(s));
    for (const a of liens) {
      if (ici && a.hash === "#" + ici.id) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    }
    ensuite();
  }, { rootMargin: marge });
  sections.forEach((s) => veille.observe(s));
};
{
  const trait = un(".nav .nav-trait");
  const poser = () => viser(trait, un(".nav a[aria-current]"));
  suivre(tous(".sec"), tous('header nav a[href^="#"]'), "-35% 0px -64% 0px", poser);
  addEventListener("resize", poser);
}

/** Sommaire des pages de texte : le dernier titre passé sous la barre. */
{
  const liens = tous(".sommaire a");
  const titres = liens.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  if (titres.length) {
    const marquer = () => {
      let i = titres.findLastIndex((h) => h.getBoundingClientRect().top < innerHeight * 0.3);
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) i = titres.length - 1;
      liens.forEach((a, k) => (k === Math.max(0, i) ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
    };
    addEventListener("scroll", marquer, { passive: true });
    marquer();
  }
}

/** Démo : trente vraies secondes, à lancer ou à faire glisser. L'import arrive à 0:24. */
{
  const demo = un("[data-demo]");
  if (demo) {
    const DUREE = 30;
    const IMPORT = 24;
    const bouton = un("button", demo);
    const libelle = un("span", bouton);
    const etat = un(".regie-etat", demo);
    const piste = un(".piste", demo);
    const curseur = un("input", piste);
    const textes = demo.dataset.status.split("|");
    const jauge = un(".app-chrono s", demo);
    const apres = un(".apres", demo);
    let minuteur = 0;
    let fin = 0;

    // La seconde capture n'est chargée que si la démo sert.
    const charger = () => {
      for (const el of tous("[data-srcset],[data-src]", apres)) {
        if (el.dataset.srcset) el.srcset = el.dataset.srcset;
        if (el.dataset.src) el.src = el.dataset.src;
        delete el.dataset.srcset;
        delete el.dataset.src;
      }
    };
    const dire = (texte) => etat.textContent !== texte && (etat.textContent = texte);
    const montrer = (reste) => {
      const heure = "0:" + String(reste).padStart(2, "0");
      for (const el of tous("[data-chrono]", demo)) el.textContent = heure;
      jauge.style.transform = `scaleX(${reste / DUREE})`;
      demo.classList.toggle("importe", reste <= IMPORT);
      curseur.value = DUREE - reste;
      piste.style.setProperty("--p", 1 - reste / DUREE);
      const texte = reste === 0 ? textes[3] : reste <= IMPORT ? textes[2] : textes[1];
      curseur.setAttribute("aria-valuetext", `${heure}. ${texte}`);
      return texte;
    };
    const arreter = (suite) => {
      clearInterval(minuteur);
      minuteur = 0;
      demo.classList.remove("en-cours");
      libelle.textContent = suite;
    };
    const battre = () => {
      const reste = Math.max(0, Math.ceil((fin - Date.now()) / 1000));
      dire(montrer(reste));
      if (reste === 0) arreter(demo.dataset.again);
    };
    for (const el of [bouton, curseur]) {
      el.addEventListener("pointerenter", charger, { once: true });
      el.addEventListener("focus", charger, { once: true });
    }
    bouton.addEventListener("click", () => {
      charger();
      if (minuteur) {
        montrer(DUREE);
        dire(textes[0]);
        return arreter(demo.dataset.play);
      }
      // Reprend là où le curseur a été laissé ; repart de 0:30 s'il est au bout.
      const reste = DUREE - Number(curseur.value) || DUREE;
      fin = Date.now() + reste * 1000;
      libelle.textContent = demo.dataset.stop;
      minuteur = setInterval(battre, 200);
      demo.classList.add("en-cours");
      battre();
    });
    curseur.addEventListener("input", () => {
      charger();
      const reste = DUREE - Number(curseur.value);
      if (minuteur || reste) arreter(reste ? demo.dataset.play : demo.dataset.again);
      dire(montrer(reste));
      if (!reste) arreter(demo.dataset.again);
    });
    montrer(DUREE);
    dire(textes[0]);
    bouton.hidden = piste.hidden = false;
  }
}

/** Build : survoler, cibler ou toucher une partie la met en lumière dans la capture. */
{
  const build = un("[data-build]");
  if (build) {
    const boutons = tous("[data-zone]", build);
    let garde = null;
    const eclairer = (b) => {
      if (b) build.dataset.zone = b.dataset.zone;
      else delete build.dataset.zone;
      boutons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    };
    boutons.forEach((b) => {
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("pointerenter", (e) => e.pointerType === "mouse" && eclairer(b));
      b.addEventListener("focus", () => b.matches(":focus-visible") && eclairer(b));
      b.addEventListener("blur", () => eclairer(garde));
      b.addEventListener("click", () => eclairer((garde = garde === b ? null : b)));
    });
    un(".build-zones", build).addEventListener("pointerleave", () => eclairer(garde));
  }
}

/** Statistiques : les cinq écrans deviennent cinq onglets. */
{
  const atlas = un("[data-atlas]");
  if (atlas) {
    const planches = tous(".planche", atlas);
    const liste = document.createElement("div");
    liste.className = "onglets";
    liste.setAttribute("role", "tablist");
    liste.setAttribute("aria-label", atlas.dataset.atlas);
    const trait = Object.assign(document.createElement("span"), { className: "nav-trait" });
    const onglets = planches.map((p) => {
      const o = Object.assign(document.createElement("button"), { type: "button", id: `onglet-${p.id}`, textContent: un("h3", p).textContent });
      o.setAttribute("role", "tab");
      o.setAttribute("aria-controls", p.id);
      p.setAttribute("role", "tabpanel");
      p.setAttribute("aria-labelledby", o.id);
      return o;
    });
    liste.append(...onglets, trait);
    let choix = Math.max(0, planches.findIndex((p) => "#" + p.id === location.hash));

    const choisir = (i, cibler = false) => {
      const sens = Math.sign(i - choix);
      choix = i;
      onglets.forEach((o, k) => {
        o.setAttribute("aria-selected", String(k === i));
        o.tabIndex = k === i ? 0 : -1;
        planches[k].hidden = k !== i;
      });
      if (cibler) onglets[i].focus({ preventScroll: true });
      viser(trait, onglets[i]);
      if (!sens) return;
      liste.scrollTo({ left: onglets[i].offsetLeft - (liste.clientWidth - onglets[i].offsetWidth) / 2, behavior: calme.matches ? "auto" : "smooth" });
      if (!calme.matches)
        un(".vue", planches[i]).animate([{ opacity: 0.35, translate: `${sens * 28}px 0` }, { opacity: 1, translate: "0 0" }], { duration: 420, easing: "cubic-bezier(.16,1,.3,1)" });
    };
    onglets.forEach((o, i) => {
      o.addEventListener("click", () => choisir(i));
      // L'écran suivant est prêt avant le clic.
      o.addEventListener("pointerenter", () => (un("img", planches[i]).loading = "eager"), { once: true });
    });
    liste.addEventListener("keydown", (e) => {
      const n = onglets.length;
      const vers = { ArrowRight: (choix + 1) % n, ArrowLeft: (choix + n - 1) % n, Home: 0, End: n - 1 }[e.key];
      if (vers === undefined) return;
      e.preventDefault();
      choisir(vers, true);
    });
    atlas.classList.add("pret");
    atlas.prepend(liste);
    choisir(choix);
    const replacer = () => viser(trait, onglets[choix]);
    addEventListener("resize", replacer);
    document.fonts?.ready.then(replacer);
  }
}

/** Entrées : chaque composition arrive une fois, quand on l'atteint. */
if (!calme.matches && "IntersectionObserver" in window) {
  const blocs = tous(".sec .tete, .draft, .build, .import-in, .bilan, .histo, .profil, .collection, .atlas, .options, .refus, .trajet, .fin-in");
  const bas = innerHeight;
  const arrivee = new IntersectionObserver((entrees) => {
    for (const e of entrees) {
      if (!e.isIntersecting && e.boundingClientRect.top > 0) continue;
      e.target.classList.add("vu");
      arrivee.unobserve(e.target);
    }
  }, { rootMargin: "0px 0px -14% 0px" });
  for (const b of blocs) {
    if (b.getBoundingClientRect().top < bas) continue;
    b.classList.add("entre");
    arrivee.observe(b);
  }
}
