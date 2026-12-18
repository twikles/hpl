# Recherche : méta, champions, tier list, builds

Périmètre : fonctionnalités uniquement (jamais nom, visuel, texte ni données d'un site concurrent). API Riot officielle, pas d'overlay, clé personnelle 20/s et 100/2 min.
Sources : les pages publiques des sites de stats (tier list, page champion, contres, synergies, builds, filtres rôle/rang/patch/région) donnent le catalogue ; le détail de volume est une estimation statistique de ma part (à valider sur la base réelle).

## 1. Ce que la base contient déjà (crates/server/src/db.rs)

- `players(puuid, tier, last_crawled_at)`, `matches(match_id, patch, game_creation, tier_rank)`, `bans(match_id, champion_id)`.
- `builds` : une ligne par (partie, champion) avec patch, rôle, victoire, runes (style principal/secondaire, perks, éclats), sorts, objets de départ, objets principaux + minutes d'achat, bottes, chemin de compétences et ordre de max, `tier_rank`.
- `match_summaries` (corps JSON, historique), `lp_snapshots`, `tracked_players`.
- Crawl : EUW1, uniquement la file 420 (classé solo/duo), tous rangs. Seuil `MIN_GAMES` = 100 (drapeau `low_data`).
- API actuelle : `/v1/meta`, `/v1/stats/{champion}` (rôle, patch, tranche de rang `tier=`/`max=`) -> `ChampionStats` : winrate, pickrate, banrate, runes, sorts, objets de départ, objets principaux + timings, bottes, ordre des compétences.

Manques structurels : la table `builds` ne garde ni l'adversaire de lane, ni les coéquipiers, ni l'ordre complet des objets au-delà du cœur, ni la durée de partie, ni la région, ni la file. Donc matchups, synergies, évolution par patch détaillée, modes ARAM/Arena et multi-région exigent de nouvelles colonnes/tables (et un re-crawl partiel : les parties déjà lues ne sont pas stockées brutes, seuls `match_summaries` et `builds` existent).

## 2. Tableau des fonctionnalités

Légende volume : parties par cellule (champion x rôle x tranche de rang x patch) pour des chiffres fiables (marge winrate ~ +/-3 points à 95 % à N=1000 ; ~ +/-1 point à 10 000). Complexité : S = jours, M = 1-2 semaines, L = plus. Endpoints Riot : tous OFFICIELS (ddragon/CDN statiques inclus).

| # | Fonction | Ce que ça fait | Données nécessaires / déjà en base | Endpoints Riot | Volume pour fiabilité | Cplx | HPL l'a ? |
|---|---|---|---|---|---|---|---|
| 1 | Tier list par rôle | Classe les champions d'un rôle en S/A/B/C... d'après winrate, pickrate, banrate | winrate/pickrate/banrate par (champion, rôle, patch, rang) : agrégable depuis `builds` + `bans` | match-v5 (ids + détail), league-v4 (seed) | >= 300-500 parties par champion/rôle pour classer ; 100 min. pour afficher | S-M | Non (API `/stats` par champion seulement ; roadmap phase 4) |
| 2 | Filtre rang | Tranches (Fer-Bronze, ..., Diamant+, Master+) | `tier_rank` présent, `Bracket` déjà géré | league-v4 | idem, les rangs hauts sont rares : Master+ demande des semaines | S | Oui (stats), pas sur tier list |
| 3 | Filtre patch | Patch courant / précédent | `patch` présent, repli patch précédent (`from_previous_patch`) | ddragon versions | purge/rafraîchissement à chaque patch : ~ 1-2 semaines pour remplir | S | Partiel (repli seul, pas de sélecteur) |
| 4 | Filtre région | EUW, KR, NA... | colonne `region` absente ; 1 région crawlée | match-v5 routage régional (europe/asia/americas), league-v4 par plateforme | x N régions : quota partagé = la limite réelle (voir §4) | M-L | Non (idée « Corée » validée en attente) |
| 5 | Winrate / pickrate / banrate d'un champion | Chiffres en tête de page champion | présents | match-v5 | 300+ pour winrate ; banrate demande les `bans` de toutes les parties (ok) | S | Oui |
| 6 | Pickrate par rôle (répartition des rôles) | Où le champion est joué | `builds.role` | match-v5 (teamPosition) | 300 | S | Partiel (stats par rôle ; pas d'affichage de la répartition) |
| 7 | Runes les plus fortes + variantes | Page principale/secondaire, éclats, 2-3 alternatives | présent (1 meilleure) ; alternatives : même table | match-v5 (perks) | 300 par variante ; sinon regrouper par arbre | S | Partiel (une seule page) |
| 8 | Sorts d'invocateur | Paire la plus jouée / meilleure | présent | match-v5 | 200 | S | Oui |
| 9 | Objets de départ, bottes | Les plus courants/gagnants | présent | match-v5 | 200 | S | Oui |
| 10 | Build d'objets (cœur + ordre + timings) | 3 premiers objets, minute d'achat, objets de fin/situationnels | cœur + minutes présents ; objets 4-6 et situationnels absents | match-v5 + **match-v5 timeline** (coût : 1 appel de plus par partie) | 500+ pour ordre fiable | M | Partiel (cœur seul) |
| 11 | Builds alternatifs | Plusieurs builds par champion (ex. AP vs tank) | regroupement d'objets cœur par signature | match-v5 | 1000+ par champion/rôle pour clusters stables | M | Non (phase 4) |
| 12 | Ordre des compétences | Niveaux 1-18 + ordre de max | présent (`skill_path`, `skill_max_order`) | match-v5 timeline (niveaux de compétence) | 300 | S | Oui |
| 13 | Matchups / contres (champion vs adversaire de lane) | Winrate contre chaque adversaire, liste « contres » et « forts contre » | **absent** : adversaire de lane non stocké (à ajouter : `opponent_champion_id` par ligne `builds`) | match-v5 (même rôle, équipe adverse) | **très exigeant** : 100-200 parties par paire pour afficher, 500+ pour fiable ; 170 champs x ~170 : n'afficher que les paires fréquentes | M (+ re-crawl) | Non (phase 3-4) |
| 14 | Ordre de matchup par rôle + delta (gold/CS à 15 min) | Écart d'or/CS au 15 selon matchup | timeline minute 15 | match-v5 timeline | 200 par paire | L | Non |
| 15 | Synergies (duo bot, jungle-mid...) | Winrate d'un champion avec chaque allié | **absent** : coéquipiers non stockés (table paire `team_pairs` : champion A, B, rôles, win) | match-v5 | 200-500 par paire ; limiter aux paires de rôles utiles (ADC+Support, Jungle+Mid) | M | Non |
| 16 | Évolution par patch | Courbe winrate/pick/ban par patch | agrégat par patch : possible depuis `builds` tant que les anciens patchs sont conservés (vérifier la purge) | match-v5 | 300 par patch ; le patch courant se remplit en ~ 1-2 semaines | S-M | Non (phase 4) |
| 17 | Comparaison de champions | 2 champions côte à côte (stats, builds, rôles) | agrégats existants ; matchup direct si #13 | — | combiné des volumes ci-dessus | S (après #1/#5) | Non |
| 18 | Stats de maîtrise globale d'un champion | Winrate selon temps de jeu/nb de parties, durée de partie | `game_duration` absent ; durée dans match-v5 | match-v5 | 1000 par tranche de durée | M | Non |
| 19 | Winrate par durée de partie (courbe) | Montée en puissance du champion | ajouter durée en base | match-v5 | 1000+ par champion | S-M | Non |
| 20 | Stats par mode : ARAM | Builds/runes/objets ARAM, winrate | tables séparées ou colonne `queue_id` ; ARAM = file 450 | match-v5 (filtre `queue=450`), ids via match-v5 par joueur (pas de ladder ARAM : seed = joueurs déjà connus) | volumes importants, joueurs ARAM non classés : seed via parties déjà vues | M | Non (phase 5) |
| 21 | Stats par mode : Arena | Winrate par champion, augments, placements 1-8 | file 1700 ; augments + placement dans match-v5 | match-v5 | 1000+ ; mode saisonnier, patchs d'augments | M-L | Non (phase 5) |
| 22 | Autres files (Flex, normales, rotatives) | Même tableau | `queue_id` ; Flex = 440 | match-v5 | idem | S-M | Non |
| 23 | Notes de patch (changements champions/objets) | Liste des buffs/nerfs du patch, lien avec l'évolution winrate | texte non exposé par une API ; DDragon fournit les **données** (stats de base, sorts, objets) : comparer version N vs N-1 donne un diff automatique | ddragon (versions + champion.json + item.json) | n/a | M | Non |
| 24 | Détail champion (sorts, passifs, stats de base) | Fiche descriptive | DDragon déjà utilisé (`ddragon.rs`) | ddragon | n/a | S | Partiel (noms/icônes seulement) |
| 25 | Détail objets (recettes, stats, coût) | Page objet : recette, achat le plus courant, winrate avec | ddragon + `core_items` | ddragon, match-v5 | 300 par objet/champion | S-M | Non |
| 26 | Page runes (winrate par rune/arbre) | Classement global | `perk_ids` | match-v5 | 1000 par rune | S | Non |
| 27 | Maîtrise / pool de champions conseillé | « Champions forts au patch pour toi » | profil + tier list | champion-mastery-v4, league-v4 | n/a | M | Non (dépend #1) |
| 28 | Champions rotation gratuite | Liste de la semaine | — | champion-v3 (rotations) | n/a | S | Non |
| 29 | Classement « meilleurs joueurs d'un champion » (OTP) | Meilleurs joueurs, leur build | par champion : joueurs par winrate/volume dans notre base | league-v4 (ladders), match-v5 | peu de parties par joueur, confidentialité à voir | M-L | Non |
| 30 | Import auto depuis la page champion | Bouton « importer ce build » | déjà le cœur de l'appli (LCU) | LCU officiel | n/a | S | Oui (sélection de champion) |
| 31 | Pick/ban en sélection (suggestions de pick selon alliés/adversaires) | Aide au draft, exploite #13 et #15 | #13 + #15 | match-v5 | idem #13 et #15 | L | Non (phase 3) |

## 3. Écarts et risques

- **Volume** : un seul crawler sur une clé personnelle. À 100 requêtes/2 min (~ 0,83/s en continu), avec 1 appel de liste de parties pour N parties + 1 appel de détail par partie, soit **~ 40-50 parties/min au mieux**, ~ 60 000-70 000/jour, en réalité 30-50 % de moins car 30 % du quota est réservé aux joueurs (voir HANDOFF). Compter : 100 000-250 000 parties/semaine, à répartir sur 170 champions x 5 rôles x ~ 5 tranches de rang : les rangs bas et moyens (Emerald-) se remplissent, mais **les paires matchups/synergies resteront creuses** hors des champions populaires.
- **Timeline** (builds d'objets complets, deltas à 15 min) double ~ le coût par partie : à réserver à un échantillon (ex. Emerald+).
- **Fenêtre de patch** : tout est recalculé chaque patch (~ 2 semaines) ; il faut conserver les anciens patchs pour #16.
- **Région** : un second serveur de routage régional (KR) partage la même clé mais aussi le même quota : chaque région divise la vitesse de remplissage.
- **Modes** : ARAM/Arena n'ont pas de ladder (pas de seed league-v4) ; on part des joueurs déjà connus.

## 4. Priorisation proposée

**Lot A (faible coût, valeur immédiate, données déjà là)**
1. #1/#2/#3 Tier list par rôle et rang avec sélecteur de patch, #5-#6 (répartition des rôles), #17 comparaison de deux champions. Source : agrégation SQL sur `builds`/`bans`. Coût : endpoint `/v1/tierlist` + écran.
2. #7/#8/#9/#12 déjà couvertes : ajouter alternatives de runes/objets.
3. #24/#25/#26 fiches champion/objet/rune depuis DDragon.

**Lot B (nouvelles colonnes + re-crawl, valeur forte)**
4. #16 évolution par patch (garder l'historique ; faible coût une fois #1 fait).
5. #13 matchups (ajouter `opponent_champion_id`) puis #15 synergies : ne publier que les paires ayant assez de parties ; afficher « données insuffisantes » sinon.
6. #11 builds alternatifs (clustering simple par objets cœur).
7. #23 diff de patch automatique (DDragon N vs N-1) : alternative réaliste aux notes de patch rédigées.

**Lot C (plus lourd ou dépend du quota)**
8. #20 ARAM (queue 450), puis #21 Arena (queue 1700) et #22 autres files (colonne `queue_id`).
9. #10 builds complets via timeline sur un échantillon, #14/#19 deltas et durée de partie.
10. #4 multi-région (KR) : seulement si le quota le permet ; sinon rester EUW.
11. #27-#31 : conseils personnalisés, rotation, OTP, draft assistant (dépendent de #1, #13, #15).

Ordre de valeur/coût : A1 -> A2 -> A3 -> B4 -> B5 -> B7 -> C8 -> reste.

## 5. Résumé (10 lignes)

1. 31 fonctions inventoriées ; HPL en a pleinement 5 (winrate/pick/ban, sorts, départ/bottes, ordre de compétences, import auto) et partiellement 5.
2. La base contient déjà tout pour la tier list par rôle/rang/patch (`builds`, `bans`, `tier_rank`, `patch`) : simple agrégation, pas de nouveau crawl.
3. Matchups, synergies et évolution fine exigent de stocker adversaire de lane et coéquipiers (nouvelles colonnes), donc un re-crawl.
4. Seule la file 420 est crawlée ; ARAM (450) et Arena (1700) demandent un `queue_id` et un seed par joueurs connus.
5. Quota clé perso : ~ 60 000 parties/jour au plus, 100-250 000/semaine réalistes : suffisant pour tier list et builds, juste pour matchups.
6. Seuils conseillés : 100 pour afficher, 300-500 pour fiable (winrate +/-3 pts à N=1000), 100-200 par paire de matchup.
7. Notes de patch : aucune API ; proposer un diff automatique DDragon version N vs N-1.
8. Timeline (builds complets, deltas) double le coût par partie : échantillon Emerald+ seulement.
9. Multi-région partage le même quota : à garder en dernier.
10. Ordre : tier list/comparaison -> fiches DDragon -> historique par patch -> matchups/synergies -> modes -> multi-région.
