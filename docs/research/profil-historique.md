# Recherche — Profil joueur, historique, stats personnelles

Périmètre : fonctionnalités uniquement (jamais nom, visuel, texte ou données d'un concurrent). API Riot officielle seulement, pas d'overlay. Quota clé perso : 20/s et 100/2 min (le limiteur réserve 30 % aux requêtes joueur).
Note de méthode : l'inventaire des fonctions de la catégorie vient de la connaissance générale des pages publiques de ce type de sites (pas de consultation page par page ici) ; l'état « HPL l'a déjà » est vérifié dans le code (`crates/server/src/player`, `crates/shared/src/profile.rs`, `app/ui/src/screens`).

## État réel de HPL (vérifié)
- Serveur : `/v1/profile/{nom}/{tag}`, `/v1/history/{puuid}`, `/v1/lp/{puuid}`. Appels Riot utilisés : account-v1 (par Riot ID), summoner-v4 (par puuid), league-v4 (entrées par puuid), match-v5 (ids + détail), `match-v5/.../timeline` (crawler uniquement, pour les builds).
- Base : `match_summaries` (corps JSON compact, 30 jours), `lp_snapshots`, `tracked_players`. Cache mémoire TTL 2 min.
- Appli : écrans Profil (cartes rang solo/flex, courbe LP, top champions sur 20 parties, forme récente, recherche Riot ID, retour à mon profil) et Historique (20 parties, détail 2 équipes, « charger plus »).
- Absent : maîtrise, stats par rôle/file, scores de performance, timeline affichée, records, favoris/amis persistants, multi-comptes, partage, saisons, comparaison.

## Tableau des fonctions

Coût en appels = appels Riot supplémentaires par action (hors cache). Complexité S/M/L.

| # | Fonction | Ce que ça fait | Endpoint(s) Riot officiel(s) | Coût en appels | Donnée à stocker serveur | Cplx | HPL l'a ? |
|---|---|---|---|---|---|---|---|
| 1 | Recherche par Riot ID | Trouver un joueur par Nom#TAG | account-v1 by-riot-id | 1 (+2 profil) | — | S | OUI |
| 2 | Profil : identité, niveau, icône | En-tête du profil | account-v1, summoner-v4 | 2 | cache | S | OUI |
| 3 | Rang et LP solo/flex | Cartes de rang, bilan V/D | league-v4 entries by-puuid | 1 | cache | S | OUI |
| 4 | Rang le plus haut de la saison / séries de promo | Pic de rang, état de promotion | league-v4 (série non exposée de façon fiable) ; pic dérivé de nos relevés | 0 | max dérivé de `lp_snapshots` | S | NON (données partielles) |
| 5 | Courbe de LP | Évolution des LP dans le temps | league-v4 (relevés répétés) | 1/relevé | `lp_snapshots` | S | OUI |
| 6 | LP gagnés/perdus par partie | Delta de LP associé à chaque partie | league-v4 avant/après (rapprochement par horodatage avec match-v5) | 0 si relevés assez fréquents | lien snapshot ↔ match, delta | M | NON |
| 7 | Historique de parties (liste) | Parties récentes, KDA, CS, objets, durée | match-v5 ids + match | 1 + 1/partie (10 ids/page) | `match_summaries` | M | OUI |
| 8 | Filtres d'historique (file, champion, rôle, résultat) | Filtrer la liste | match-v5 ids `queue`/`type` ; sinon filtre local sur le stocké | 0–1 | index sur le stocké | S | NON |
| 9 | Détail de partie (10 joueurs) | Tableau des deux équipes, runes, sorts, dégâts, or | match-v5 match | 0 (déjà stocké) | idem | M | OUI (partiel : pas de vision, dégâts subis, soins, objectifs) |
| 10 | Stats étendues par joueur de la partie | Vision, dégâts subis/tankés, soins, contrôle, objectifs, multi-kills, premier sang | match-v5 match (déjà dans la réponse) | 0 | élargir le corps compact | S | NON |
| 11 | Timeline de partie | Courbe or/XP par minute, kills, objectifs, achats | match-v5 timeline | +1 par partie consultée | frames compactées (or/XP/CS toutes les min, événements clés) ; ~quelques Ko/partie | L | NON (timeline utilisée seulement par le crawler) |
| 12 | Écart d'or/XP face à l'adversaire de lane | Avance à 10/15 min | match-v5 timeline | idem 11 | dérivé de 11 | M | NON |
| 13 | Ordre des objets et des compétences joués | Achats et montée de sorts réels | timeline | idem 11 | dérivé de 11 | M | NON |
| 14 | Score de performance par partie | Note composite (KDA, dégâts, vision, objectifs, CS) pondérée par rôle | match-v5 match | 0 | note stockée par partie | M | NON |
| 15 | Rang du joueur dans la partie (MVP / « ace ») | Classement 1–10 selon le score | idem 14 | 0 | dérivé | S | NON |
| 16 | Stats par champion | V/D, KDA, CS/min, dégâts, or par champion | match-v5 (agrégation de l'historique) | 0 après historique rempli | agrégats par puuid/champion | M | OUI (partiel : top 5 sur 20 parties) |
| 17 | Stats par rôle et par file | Répartition et winrate par poste/file | match-v5 | 0 | agrégats par puuid/rôle/file | S | NON |
| 18 | Moyennes personnelles | KDA, CS/min, vision/min, dégâts/min, durée moyenne | match-v5 | 0 | agrégats | S | NON |
| 19 | Comparaison à la moyenne du rang | Mon CS/min, KDA, vision vs moyenne de mon rang et de mon champion | match-v5 + nos agrégats du crawler | 0 | moyennes par rang/champion/rôle (à ajouter au crawler) | L | NON (crawler stocke des builds, pas ces moyennes) |
| 20 | Comparaison de deux joueurs | Côte à côte (rang, champions, moyennes) | mêmes que 3, 16, 18 | 2 profils | — | M | NON |
| 21 | Face-à-face / amis dans une partie | Parties jouées avec ou contre un joueur donné | match-v5 (stocké) | 0 | index puuid ↔ match | M | NON |
| 22 | Records personnels | Plus de kills, meilleur KDA, plus longue série, plus gros dégâts, plus de multi-kills | match-v5 | 0 | records par puuid | S | NON |
| 23 | Séries V/D et tendance | Série en cours, tilt, forme sur 5/10/20 | match-v5 | 0 | dérivé | S | OUI (forme sur 20, pas les séries) |
| 24 | Maîtrise des champions | Niveau, points, dernier jeu, coffre | champion-mastery-v4 by-puuid (top et tous) | 1 | cache 1 h, snapshot pour progression | S | NON |
| 25 | Score de maîtrise total et progression | Total, jalons de niveau | champion-mastery-v4 scores | 1 | snapshot | S | NON |
| 26 | Défis (challenges) | Niveau, jetons, progression par défi | lol-challenges-v1 player-data | 1 | cache | M | NON |
| 27 | Rotation et jeu gratuit | Champions gratuits de la semaine | lol-champion-v3 rotations | 1/jour | cache | S | NON (hors périmètre profil) |
| 28 | Partie en cours d'un joueur | Détecter qu'il est en partie, composition | spectator-v5 active-games | 1/vérif | aucun (volatil) | M | NON (relève de la phase 3) |
| 29 | Rafraîchir / mise à jour du profil | Bouton « actualiser », indication de fraîcheur | tous | 3–5 | horodatage de dernier rafraîchissement | S | NON (cache 2 min seulement, sans bouton ni fraîcheur affichée) |
| 30 | Historique complet au-delà de 20 parties | Remonter plus loin (limite Riot : ~2 ans, 100 ids/appel) | match-v5 ids (`start` jusqu'à 100) | 1 par 100 ids + 1/partie | tout garder compact (rétention actuelle : 30 jours) | M | NON (30 jours) |
| 31 | Saisons / parties par patch | Bilan par saison/patch, rang de fin de saison | match-v5 (champ version) ; rang passé non fourni par Riot | 0 | agrégats par patch ; relevés de rang conservés | M | NON |
| 32 | Favoris / amis | Liste de joueurs suivis, rang et dernière partie en un coup d'œil | profil + historique par ami | 3 par ami/actualisation | liste côté appli (locale) ; côté serveur `tracked_players` existe | M | NON (recherche ponctuelle, retour « mon profil » seulement) |
| 33 | Recherches récentes | Historique des recherches | — | 0 | local à l'appli | S | NON |
| 34 | Multi-comptes (smurf/second compte) | Associer plusieurs Riot ID à une personne, vue fusionnée | account-v1, + profil par compte | 3 par compte | table de liens locale (appli) | M | NON |
| 35 | Changement de pseudo | Retrouver un joueur dont le Riot ID a changé | account-v1 by-puuid | 1 | puuid comme clé (déjà le cas) | S | partiel (clé = puuid) |
| 36 | Multi-régions | Profil sur d'autres plateformes (KR, NA…) | mêmes endpoints, base régionale | idem | région dans les clés | M | NON (EUW seul ; idée « Corée » validée en attente) |
| 37 | Partage | Copier un lien / une carte image du profil ou d'une partie | aucun | 0 | éventuellement un jeton de lien | M | NON (lien utile seulement si serveur joignable par les amis ; sinon export image/texte local) |
| 38 | Récap après partie | Résumé juste après la fin : KDA, note, LP gagnés/perdus | match-v5 + league-v4 | ~3 | stocké (cf. 6, 14) | M | NON (phase 6 de la feuille de route) |
| 39 | Notifications de fin de partie | Notification système quand la partie d'un ami se termine | match-v5 (sondage) | 1/ami/sondage | état de dernier match connu | M | NON |
| 40 | Export des données | CSV/JSON de l'historique personnel | — | 0 | — | S | NON |

## Contraintes de coût à garder en tête
- Un profil neuf = 3 appels ; une page d'historique de 10 parties = 11 appels ; chaque timeline = +1. Avec 100 appels / 2 min (70 % pour le crawler, 30 % réservés aux joueurs ≈ 30 appels / 2 min), un joueur neuf coûte déjà ~25 % de la réserve : le remplissage doit se faire en arrière-plan, par petits lots, et profiter du stockage compact.
- Tout ce qui est calculé depuis `match_summaries` (stats par champion/rôle/file, records, séries, score, comparaisons entre joueurs déjà vus) coûte 0 appel : à privilégier.
- Les timelines ne se prennent qu'à la demande (partie ouverte) ; ne pas les prendre pour tout l'historique.
- Rétention actuelle de 30 jours bloque les stats « saison » : décider d'une rétention plus longue (corps compact ≈ 2–4 Ko/partie, soit ~4 Mo pour 1000 parties).

## Priorisation proposée

**Vague A — gros gain, zéro ou peu d'appels (calcul sur l'existant)**
1. #10 + #14 + #15 : stats étendues et score de performance par partie (S+M).
2. #16/#17/#18/#22/#23 : stats par champion/rôle/file, moyennes, records, séries (S/M, une seule table d'agrégats).
3. #8 : filtres d'historique (S).
4. #29 + #33 + #32 (version locale) : bouton actualiser avec fraîcheur, recherches récentes, favoris/amis enregistrés dans l'appli (S/M).
5. #24 + #25 : maîtrise des champions (1 appel, S).

**Vague B — valeur forte, un peu plus de travail**
6. #30 : rétention longue et historique profond (prérequis de saisons et records significatifs).
7. #6 : LP par partie (rapprochement relevés ↔ parties ; relevé rapproché après chaque partie pour les joueurs suivis).
8. #20 + #21 : comparaison de deux joueurs, parties jouées ensemble.
9. #11/#12/#13 : timeline à la demande (or/XP, objectifs, achats réels).
10. #31 : bilans par patch/saison.

**Vague C — plus lourd ou dépendant d'autres phases**
11. #19 : comparaison à la moyenne du rang (nécessite des moyennes par rang/champion/rôle dans le crawler ; lié à la phase 6).
12. #38/#39 : récap après partie et notifications d'amis.
13. #34/#35 : multi-comptes ; #36 : multi-régions ; #26 : défis ; #37 : partage (image/texte local d'abord).
14. #28 : partie en cours d'un joueur (phase 3, hors de ce domaine).

**À écarter ou différer** : #4 (séries de promotion non fiables via l'API), #27 (hors domaine), #40 (faible valeur), lien de partage public (le serveur n'est pas exposé sur Internet).
