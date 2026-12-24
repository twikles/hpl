# Roadmap interface de HPL

Document destiné à un agent (Claude) qui reprend le travail sur **l'interface** : apparence,
transitions, couleurs, lisibilité, confort d'utilisation. Une fonctionnalité viendra ensuite
(voir la dernière section).

> **Fait en 0.69.0 à 0.72.0 (24/12)** : états des boutons et des champs, anti double clic,
> ouvertures et fermetures, fenêtres, info-bulles, notifications, lignes et tris, états vides.
> Le code commun est dans `app/ui/src/ui/` et `app/ui/src/styles/` : le réutiliser.
> Restent ouverts : découpage et nettoyage de `theme.css` (I1), textes encore petits (I2), et les
> essais sous Windows. Les chiffres « état de départ » ci-dessous datent d'avant : remesurer.

## Avant de commencer

1. Lire [`HANDOFF.md`](HANDOFF.md) (règles du projet) et [`AGENTS.md`](AGENTS.md) (méthode, règles de code).
2. **Travailler sur une branche `ui/<sujet>` et ouvrir une pull request. Ne jamais pousser sur
   `main`** : un push y déploie le serveur, et un changement de version publie l'application.
   Ne pas changer le numéro de version.
3. Aucun secret dans le dépôt, les captures ou les rapports. Ne jamais ouvrir un fichier `.env`.
4. Règles Riot : rien qui aide à décider pendant la partie au-delà de ce qui existe ; en cas de
   doute, ne pas faire. Aucune copie d'un autre site ou logiciel (logo, visuels, textes, code).
5. **L'apparence actuelle plaît au propriétaire : on la soigne, on ne la remplace pas.** Tout
   changement visible de mise en page ou de couleurs se montre d'abord en capture avant/après
   et attend son accord. Une proposition d'uniformisation complète des onglets a déjà été refusée.

## Voir l'interface sans Windows ni League

```bash
cd app/ui && npm ci && npm run dev
```

Puis ouvrir `http://127.0.0.1:5173/demo.html` (port affiché par Vite). Paramètres :
`?scenario=idle` (navigation libre), `selection`, `loading`, `recap`… et
`&tab=home|profile|history|tierlist|ladder|matchups|compare|studio|live|recap|collection|settings|champion`,
`&lang=fr`. La fenêtre fait au minimum 1100x700, par défaut 1280x800.

Vérifications à chaque lot : `npm test -- --maxWorkers=2` puis `npm run build`.

## État mesuré au départ (version 0.68.0)

| Point | Constat |
|---|---|
| `app/ui/src/theme.css` | un seul fichier d'environ 3 500 lignes |
| Couleurs | 101 valeurs hexadécimales différentes, alors que des variables existent |
| Tailles de texte | 81 valeurs différentes ; 192 déclarations sous 12 px |
| Arrondis | 50 valeurs différentes de `border-radius` |
| Mouvement | variables `--d-fast` 100 ms, `--d-close` 150, `--d-open` 200, `--d-big` 350 et `--ease` présentes, mais des durées restent écrites en dur (300, 400 ms…) |
| Onglets | marges, en-têtes, boutons de vue, filtres actifs et écrans vides diffèrent d'un onglet à l'autre |

Remesurer avant de travailler : ces chiffres bougent.

## Lots, dans l'ordre

Un lot = une pull request. Captures avant/après à 1100x700 et 1280x800.

### I0 — Inventaire (aucun changement visible)
- Capturer chaque onglet, dans chaque état : chargé, chargement, vide, erreur, hors ligne.
- Lister les écarts avec fichier et ligne, classés par gêne réelle pour l'utilisateur.
- **Fini quand** la liste est dans la pull request et que le propriétaire a choisi quoi corriger.

### I1 — Fondations (jetons)
- Échelles uniques : espacements (base 4 px), tailles de texte (6 à 8 pas), arrondis (3 ou 4),
  couleurs nommées par rôle (fond, surface, bord, texte, accent, victoire, défaite, alerte).
- Remplacer les valeurs en dur par les variables, sans changer le rendu (comparer les captures).
- Découper `theme.css` par domaine.
- **Fini quand** aucune couleur ni durée en dur ne reste hors des jetons.

### I2 — Lisibilité et accessibilité
- Texte courant au moins 12 px (13 à 14 px de préférence) ; chiffres en `tabular-nums`.
- Contraste : 4,5:1 pour le texte, 3:1 pour les grands textes, les bords utiles et les icônes.
- Cibles cliquables d'au moins 24x24 px, plutôt 32 px ou plus.
- Focus visible partout, parcours au clavier complet, information jamais portée par la seule couleur.
- Thème sombre : pas de noir pur ; la hauteur se lit par des surfaces un peu plus claires plus
  que par l'ombre ; accents peu saturés et peu nombreux.
- **Fini quand** une revue d'accessibilité ne trouve plus de défaut bloquant.

### I3 — Mouvement et transitions
Principe : un mouvement explique un changement ; il ne décore pas et ne fait jamais attendre.

| Cas | Durée | Courbe |
|---|---|---|
| Survol, appui, petite bascule | 80 à 120 ms (`--d-fast`) | `--ease` |
| Fermeture, disparition | 150 ms (`--d-close`) : plus court que l'ouverture | accélération |
| Ouverture de menu, infobulle, panneau | 160 à 250 ms (`--d-open`) | décélération |
| Changement d'onglet ou de page | 200 à 300 ms | fondu avec léger déplacement (8 px au plus) |
| Grand élément, bannière | 350 ms au plus (`--d-big`) | `--ease` |

- Changement de page : `document.startViewTransition` si la fonction existe (WebView2 suit la
  version d'Edge), sinon changement immédiat. Ne pas utiliser le composant `<ViewTransition>` de
  React, encore expérimental : le projet est en React 18.
- Animer `transform` et `opacity`, pas `width`, `height`, `top` ni `left`.
- `prefers-reduced-motion` : déplacements et zooms supprimés, l'appli reste entièrement utilisable.
- Rien ne doit coûter d'images pendant qu'une partie tourne : mesurer l'overlay et la fenêtre
  réduite.
- **Fini quand** chaque changement d'écran, d'onglet et de panneau suit ce tableau.

### I4 — États et retours
- Un composant d'écran vide unique : ce qui manque, pourquoi, et l'action à faire.
- Chargements : squelettes à la taille du contenu (aucun saut de mise en page) ; rien avant
  environ 200 ms d'attente.
- Toute action répond tout de suite (état du bouton), puis confirme ou explique l'échec avec une
  issue. Messages en français simple, sans jargon.
- **Fini quand** chaque onglet a ses états vide, chargement et erreur.

### I5 — Finitions par onglet
Un onglet par pull request, du plus utilisé au moins utilisé : Tableau de bord, Sélection,
Après-partie, Historique, Profil, Tier list et champion, puis les autres. Alignements, hiérarchie,
densité, textes tronqués, noms longs, fenêtre à la taille minimale, langues `fr` et `en`.

## Méthode

- Tests d'abord pour tout comportement.
- Après chaque lot : revue critique (hiérarchie, cohérence) et revue d'accessibilité sur les captures.
- Si des skills de design sont installés (`impeccable`, `ui-ux-pro-max`, `design-critique`,
  `accessibility-review`), les utiliser ; leurs conseils ne passent pas avant les règles ci-dessus.

## Sources

- [Courbes et durées, WinUI](https://learn.microsoft.com/en-us/windows/apps/design/motion/timing-and-easing) (83, 167, 250 ms)
- [Mouvement, Fluent 2](https://fluent2.microsoft.design/motion)
- [Appliquer le mouvement, Atlassian](https://atlassian.design/foundations/motion/applying-motion)
- [View Transitions, Chrome](https://developer.chrome.com/docs/web-platform/view-transitions)
- [`<ViewTransition>`, React](https://react.dev/reference/react/ViewTransition)
- [Thème sombre, Material](https://m2.material.io/design/color/dark-theme)
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) (contrastes 1.4.3 et 1.4.11, cibles 2.5.8)

Les durées du tableau sont un choix pour HPL, inspiré de ces sources.

## Ensuite : « Meilleurs moments »

Seule fonctionnalité retenue pour l'instant, à commencer après l'interface.

**Aujourd'hui** : Ctrl+F10 garde un clip et Ctrl+F9 note l'instant (`crates/record`,
`app/src-tauri/src/recording.rs`) ; l'application ne fait que lister les fichiers dans les
réglages et ouvrir le dossier. L'enregistrement est expérimental et sans son.

**À obtenir**
- Un écran qui range les clips et les instants notés avec leur partie : champion, résultat, date.
- Lecture dans l'application.
- Depuis l'écran d'après-partie, un repère sur la barre de temps ouvre le moment correspondant.
- Supprimer un clip, toujours sur action et confirmation du joueur ; HPL n'efface rien seul.

**Montage automatique** (retenu aussi, après les points ci-dessus)
- Après la partie, l'application découpe dans l'enregistrement les moments forts du joueur
  (éliminations en série, pentakill, objectif volé) à partir des événements de la chronologie, et
  les assemble en une vidéo gardée sur le PC.
- À vérifier d'abord : la fiabilité de l'enregistrement sur un vrai PC, et le calage entre l'heure
  de la vidéo et l'heure de la partie (l'enregistrement ne commence pas forcément à 0:00).
- Impossible avec « Ne garder que des clips », qui ne conserve pas la partie : le dire à l'écran.

**Limites** : uniquement après la partie ; rien n'est envoyé au serveur ; les fichiers restent sur
le PC. Maquette à faire valider avant de construire. Les autres idées de fonctionnalités ont été
écartées : ne pas les commencer.
