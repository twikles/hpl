# App compagnon League of Legends : design

*17/12/2026. Nom de l'app : **HPL**.*

## Intention

Une app desktop perso (Windows) qui remplace l'usage de dpm.lol : en sélection des champions, elle importe
automatiquement les runes, les sorts et le set d'objets « méta », calculés à partir de parties de haut niveau
qu'on collecte soi-même ; et elle affiche le profil, l'historique et le détail des parties.
Utilisateur : le propriétaire, sur son PC, chez lui. Ses proches viendront plus tard (voir Non-objectifs).
Le projet doit être propre et structuré : un dépôt Git, des tests, un README d'installation.

## Objectifs
1. **MVP :** la détection de la sélection des champions et l'import des runes, sorts et objets à partir de nos propres stats méta.
2. **App complète :** profil (rang, LP, winrate), historique, détail d'une partie, partie en cours.

## Non-objectifs
- L'overlay en jeu.
- Les tier lists et les pages publiques de champions (possible plus tard, les données le permettent).
- L'accès hors de la maison et pour les proches, **en V1**. Il viendra plus tard (DuckDNS + Caddy + une clé d'accès par proche,
  ou Tailscale si la box ne permet pas d'ouvrir un port). Le code doit le permettre sans refonte : l'URL du serveur
  est réglable et l'API prévoit dès maintenant un en-tête de clé d'accès, optionnel tant qu'on reste en local.
- Mac et Linux pour l'app desktop.

## Anti-objectifs (échec même si ça marche)
- Copier le nom, le logo ou le design de dpm.lol, ou récupérer les données d'u.gg, d'op.gg ou de dpm.lol.
- Mettre la clé API Riot dans l'app desktop.
- Toucher au jeu autrement que par l'API officielle du client (LCU) : pas de lecture mémoire ni d'injection, aucun risque Vanguard.

## Contraintes
- Une clé API Riot **perso**, limitée à 20 requêtes/s et 100 requêtes/2 min. C'est elle qui fixe le débit de collecte.
- Un serveur à la maison, toujours allumé, qui fait tourner le collecteur.
- Les tests de l'app se font sur le PC Windows du propriétaire. Le développeur n'a pas League.

## Approches envisagées
- **A. Collecte sur le PC :** gratuit, mais peu de données et le PC doit rester allumé.
- **B. Collecte sur un serveur maison en continu : CHOISIE** par le propriétaire. Il a déjà un serveur. On obtient environ 3 fois plus de données et rien ne tourne sur le PC.
- **C. Reprendre les données d'autres sites :** écartée, contraire à leurs conditions d'utilisation et fragile.

## Architecture (choix du développeur)

**Langage : tout en Rust** (choix délégué par le propriétaire). Ce choix rend l'app légère en tâche de fond pendant que LoL
tourne (installateur d'environ 8 Mo, 40 à 80 Mo de RAM, contre environ 90 Mo et 150 à 300 Mo avec Electron) et le serveur
minuscule. Un module Rust commun décrit les données échangées entre le serveur, le cœur de l'app et l'interface ; les types
TypeScript de l'interface en sont générés automatiquement, pour qu'ils ne puissent pas se désynchroniser. L'installateur
Windows est produit automatiquement par GitHub (sur une machine Windows).

```
[Serveur maison]  hpl-server (Rust : axum + SQLite, image Docker)
   ├─ crawler  → API Riot (classement → liste de parties → parties + timelines)
   ├─ agrégation par patch × champion × rôle
   └─ API HTTP (réseau local) : /stats, /profile, /matches, /live
            ▲
            │ HTTP sur le réseau local (URL réglable dans l'app)
            │
[PC Windows]  HPL (Tauri 2 : cœur Rust + interface React/TypeScript)
   ├─ connexion au client LoL (lockfile + websocket LCU)
   ├─ sélection des champions → import des runes, sorts et objets
   └─ écrans Profil / Historique / Détail / Partie en cours
```

- **La clé Riot ne vit que sur le serveur**, dans une variable d'environnement. Le serveur sert de relais, avec un cache,
  pour le profil et l'historique. Les requêtes de l'utilisateur **passent avant** le crawler dans la file des limites d'appels.
- **Région :** une seule, réglable (EUW1 par défaut).
- **Niveau des parties collectées :** classé solo/duo, **Diamant+**, pour le volume ; un filtre Master+ est possible plus tard.
- **Timelines collectées** (2 requêtes par partie, environ 1 500 parties/h, environ 36 000/jour). Elles sont nécessaires
  pour l'ordre des objets et l'ordre des compétences.
- **Stockage :** on extrait seulement les champs utiles (pas le JSON brut) et on supprime les patchs de plus de 2 versions.

## Stats calculées (par patch × champion × rôle)
- Page de runes complète (principale, secondaire, fragments) : la plus jouée parmi celles qui ont un bon winrate, avec un minimum de parties.
- Sorts d'invocateur, objets de départ, bottes, 3 objets principaux dans l'ordre, ordre de montée des compétences.
- Le nombre de parties et le winrate sont affichés partout.
- **Début de patch :** tant qu'un champion a moins de N parties sur le nouveau patch (N ≈ 100, réglable), on affiche le patch précédent, signalé comme tel.
- **Données faibles :** en dessous du seuil, on affiche quand même, avec un badge « peu de données ».

## L'app : comportement
- Elle se lance avec Windows, vit dans la barre des tâches et détecte toute seule l'ouverture et la fermeture du client LoL.
- **Sélection des champions :** dès que le champion est choisi (ou survolé), l'app affiche le build pour le rôle assigné et propose un bouton « Importer ».
  En mode auto, l'import se fait au verrouillage du champion. Les runes vont dans une page dédiée « [App] … », qui est remplacée à chaque fois,
  ou qui remplace la page active s'il n'y a plus de page libre. Les sorts sont appliqués. Le set d'objets est écrit dans le client.
  Le rôle peut être changé à la main (en normale ou en ARAM, il n'y a pas de rôle assigné).
- **Profil :** le compte connecté par défaut (récupéré via le client), plus une recherche par Riot ID. On y voit le rang, les LP,
  le winrate et les champions les plus joués.
- **Historique et détail :** les 20 dernières parties (avec un bouton pour en charger plus), le KDA, les objets, la durée,
  et pour chaque partie les 10 joueurs avec leurs dégâts et leur or.
- **Partie en cours :** les 10 joueurs avec leur rang et leur winrate sur le champion.
- **Style :** voir « Design visuel » ci-dessous. Interface en français.

## Design visuel (validé)

Maquettes : https://claude.ai/artifact/PaPM3Jj9Sd1WznpUfRY3PF, direction **A · Terminal**, palette **Lavande**.
- **Mise en page de la sélection des champions :** 3 colonnes.
  - À gauche : champion, rôles, stats et fiabilité de l'échantillon.
  - Au centre : page de runes (2 arbres + fragments), puis le bouton d'import et l'option d'import automatique en bas.
  - À droite : sorts, objets de départ, build dans l'ordre avec le timing, grille des compétences sur 18 niveaux.
- **Profil :** à gauche l'identité, le rang (LP + courbe sur 30 jours + stats) et les champions les plus joués ;
  à droite l'historique (filtres Toutes, Solo/Duo, Flex) et un bouton « Charger plus ».
- **Police :** Manrope (embarquée via `@fontsource/manrope`, aucune police réseau) pour l'interface, les chiffres (`tabular-nums`, chasse fixe) et les libellés en capitales ; pas de police monospace (P0-11).
- **Couleurs (Lavande) :**
  - fond `#121117` ; panneaux `#17161E` et `#1F1D28` ;
  - lignes `#282632` et `#34313F` ; cases vides `#1B1A23` ;
  - texte `#E8E6EF`, texte secondaire `#BDB9C9`, texte discret `#908C9E` ;
  - accent `#B4A4E0`, avec du texte `#121117` sur l'accent.
- **Défaites :** affichées en gris discret, et jamais en rouge.
- Les autres palettes (sauge, ardoise, sable) restent possibles plus tard comme thème au choix.

## Méthode de travail
- **Architecte :** l'agent principal, qui écrit le plan, découpe les tâches et coordonne.
- **Agents développeurs :** un par tâche, les tâches indépendantes avancent en parallèle.
- **Agent relecteur :** il vérifie chaque tâche par rapport au plan et lance les tests avant validation.
- **Tests :** tout ce qui touche au client LoL est testé contre un faux client LCU (simulation du lockfile, du HTTPS et du websocket).
  La validation réelle se fait sur le PC Windows du propriétaire.

## Phases
1. **MVP :** le collecteur (crawl, agrégation, `/stats`) et l'app (connexion LCU, sélection des champions, import).
2. Profil, historique, détail.
3. Partie en cours.

## Laissé au développeur
L'organisation du code, le choix des bibliothèques, le schéma SQLite, l'algorithme exact de choix des runes et des builds,
et le système de mise à jour automatique de l'app.
