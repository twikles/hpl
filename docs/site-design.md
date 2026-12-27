# Site : système de design

Le site (`site/`) est en HTML, CSS et JavaScript simples, sans étape de construction.
L'anglais est à la racine, le français dans `site/fr/`. Les deux versions ont la même structure :
un changement de balisage se fait dans les deux.

| Fichier | Rôle |
|---|---|
| `site/style.css` | Tout le style, en couches : `reset, jetons, base, composants, sections, pages, adaptation, mouvement` |
| `site/site.js` | Affichage seulement. Sans lui, tout reste lisible et chaque lien fonctionne |
| `site/assets/ui/` | Détails de captures, affichés à une taille lisible |
| `site/assets/shots/` | Captures entières (fenêtre de l'accueil, README) |

## Principes

- **Deux langages de forme.** La marque (boutons, aplats, repères) est taillée à 30°, l'angle des
  lames du logo. L'application garde ses coins arrondis. On ne mélange pas les deux.
- **Montrer le détail, pas la fenêtre.** Sous l'accueil, une capture ne montre que ce dont parle
  le texte. Un écran entier réduit à la taille d'une vignette ne se lit pas.
- **Pas de décor.** Ni lueur, ni verre dépoli, ni dégradé de fond. Le relief vient des aplats, de
  l'ombre des captures et du chrono.
- **Rien d'inventé.** Les images viennent de l'application, avec ses données de démonstration, et
  la page le dit.

## Couleurs

Les composants ne lisent que des rôles : `--bg`, `--surface`, `--surface-2`, `--text`, `--text-2`,
`--text-3`, `--line`, `--line-2`, `--accent`. Une surface redéfinit ces neuf variables.

| Surface | Emploi |
|---|---|
| Nuit (par défaut) | Le produit |
| `.sur-lavande` | La marque : accueil, import, appel final, titres des pages |
| `.sec-prune` | Après la partie |
| `.sur-papier` | Vie privée, seule section claire |

`--ok`, `--ko` et `--app` reprennent les couleurs de l'application.

## Typographie

- **HPL Sans** : Mona Sans, la police de l'application, réduite aux caractères utiles. Titres en
  largeur 125 %, texte en 100 %.
- **HPL Chrono** : Anybody, pour les chiffres du chrono seulement.

Tailles de `--t-xs` à `--t-3xl`. Licences dans `site/assets/fonts/`. Un caractère absent de la
réduction s'affiche dans la police du système : vérifier après avoir ajouté un signe rare.

## Espacements, formes, mouvement

- Espacements `--s-1` à `--s-9` (pas de 4 px), `--bloc` dans une section, `--section` entre deux.
- `--pente` est la tangente de 30° : une coupe de largeur `l` a pour hauteur `l × var(--pente)`.
- Trois durées, `--d-1` (réponse), `--d-2` (état), `--d-3` (entrée), et deux courbes.
- Avec `prefers-reduced-motion`, plus rien ne bouge et tout le contenu est visible.

## Points de rupture

| Largeur | Effet |
|---|---|
| 62 rem | En dessous : menu repliable, textes et captures empilés |
| 48 rem | En dessous : captures recadrées (`*-m`), tableaux en fiches |
| 22 rem | En dessous : barre et chrono resserrés |

## Refaire une capture

L'application a une démonstration sans client ni serveur :

```bash
cd app/ui && npm ci && npx vite
```

Ouvrir `demo.html` avec les paramètres décrits en tête de `app/ui/src/demo.tsx`, par exemple
`demo.html?scenario=idle&tab=settings`. La langue se règle avec la clé `hpl.lang` (`fr` ou `en`)
du stockage local. Capturer à trois fois la taille, puis enregistrer en AVIF aux largeurs citées
dans `srcset`, avec un WebP de secours.

**Netteté.** Ne jamais afficher une capture plus large que la moitié de sa largeur réelle (un
tiers sur téléphone) : au-delà, elle est agrandie et devient floue. La démonstration charge les
illustrations depuis Data Dragon ; attendre qu'elles soient toutes affichées avant de capturer.
Les cartes de skins viennent d'images de 308 px de large : les garder sous 150 px à l'écran. Pour
montrer un skin en grand, capturer la visionneuse, qui utilise l'illustration en 1215 px.
