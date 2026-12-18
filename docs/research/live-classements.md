# Recherche : partie en cours, classements, pros/streamers, esports

Périmètre : fonctionnalités seulement (jamais nom, visuel, texte ni données d'un concurrent). API Riot officielle uniquement, pas d'overlay en jeu, clé personnelle : 20 appels/s et 100 appels/2 min (le limiteur de HPL en réserve 30 % aux joueurs, soit environ 30 appels/2 min garantis côté interactif).

Sources : pages de politique et de référence du portail développeur Riot (developer.riotgames.com : spectating-games, policies/general, api-methods) ; dpm.lol renvoie 403, les fonctions ont été déduites de l'état général de ce type d'appli (op.gg, u.gg, mobalytics, blitz, leagueofgraphs) et des pages publiques. Les points marqués **(à vérifier)** n'ont pas pu être confirmés sur la page officielle : à relire sur le portail avant de coder.

## État de HPL aujourd'hui (grep dans /root/hpl)

- Déjà là : crawl `league-exp-v4/entries` par rang/division (serveur), `league-v4 entries/by-puuid` (rangs solo/flex du profil), profil, historique 10 joueurs/partie, courbe de LP, profils d'amis par Riot ID, limiteur partagé avec réserve joueur, détection de la sélection de champion via le client local (LCU).
- Absent : tout appel spectator-v5, toute notion de partie en cours (aucune occurrence « spectator » ni « gameflow » dans le code), classements publiés, liste de comptes suivis, notifications, esports.

## Tableau des fonctions

Coût = appels Riot par action utilisateur, à froid (sans cache). Complexité : S (< 1 jour), M (quelques jours), L (une semaine ou plus ou dépendance externe).

| # | Fonction | Ce que ça fait | Endpoints Riot officiels | Coût quota | Interdits / risques Riot | Cplx | HPL l'a ? |
|---|----------|----------------|--------------------------|-----------|--------------------------|------|-----------|
| 1 | Détecter « je suis en partie » | Savoir qu'une partie a démarré pour afficher l'écran de partie | LCU local `gameflow` (hors quota) ; ou spectator-v5 `active-games/by-summoner/{puuid}` (1 appel) | 0 (LCU) ou 1 | LCU : API client officielle, pas d'overlay | S | Non (LCU sait la sélection, pas la phase de jeu) |
| 2 | Partie en cours d'un joueur (par Riot ID) | Équipes, champions, sorts, runes, bans, durée de la partie | account-v1 (Riot ID vers puuid) + spectator-v5 `active-games/by-summoner/{puuid}` | 2 | Donner l'info d'une partie sur un autre joueur est la raison d'être de spectator ; ne pas exposer d'infos cachées. Politique jeu : pas d'avantage déloyal **(à vérifier)** | S | Non |
| 3 | Rang/LP/winrate des 10 joueurs | Rang solo, winrate saison, champion favori de chacun | league-v4 `entries/by-puuid` x10 (+ éventuellement match-v5 pour winrate champion) | 10 (rang) ; 10 + 10 ids + 10 x N parties pour les stats détaillées : très cher | Pas de classement « honte »/harcèlement ; respecter les données privées | M | Partiel (ranked_by_puuid existe, pas la boucle sur 10) |
| 4 | Maîtrise champion de chaque joueur | Points de maîtrise sur le champion joué | champion-mastery-v4 `by-puuid/{puuid}/by-champion/{id}` x10 | 10 | RAS | S | Non |
| 5 | Séries de victoires/défaites | Série en cours de chaque joueur | match-v5 ids (1) + détails (N) par joueur ; ou réutiliser le stockage `history` | 10 x (1 + 5) = 60 à froid ; presque 0 avec cache serveur | Charge élevée : lazy loading obligatoire | M | Non (historique d'un joueur seulement) |
| 6 | Première partie sur un champion (« OTP »/« premier essai ») | Signaler qu'un joueur joue un champion qu'il a peu/jamais joué | champion-mastery-v4 (1 par joueur, déjà en #4) : 0 point = jamais joué | 0 de plus si #4 | Ne pas dire « troll/inter » de façon blessante (ton) | S | Non |
| 7 | Matchups de lane | Contres, bons choix, winrate du champion face à l'adversaire de lane | Aucun appel Riot : base maison (matchups déjà dans les parties crawlées) | 0 | RAS | M | Non (phase 3 de la roadmap) |
| 8 | Rôle probable des 10 joueurs | Deviner qui joue top/jungle/mid/adc/support | Aucun (heuristique sur sorts, champions, stats maison) ; spectator ne donne pas les rôles | 0 | RAS | M | Non |
| 9 | Chronomètres (objectifs, vagues, sorts adverses) | Rappel de dragon/Nashor, cooldowns | Pas d'endpoint Riot utilisable (aucune télémétrie live autorisée) ; Live Client Data API locale (port 2999) pour le propre joueur | 0 | **Risque fort** : suivre les sorts adverses en direct ou toute aide en jeu dépasse la politique Riot et l'interdiction d'overlay du projet. À exclure ; au mieux, timers génériques fixes (apparition d'objectifs) dans l'appli hors jeu **(à vérifier)** | L / exclu | Non |
| 10 | Récap de la partie qui vient de finir | Résultat, LP gagnés/perdus | match-v5 + league-v4 avant/après | 3-4 | RAS | S | Partiel (courbe de LP) |
| 11 | Classement par région / rang (Challenger, Grandmaster, Maître) | Liste ordonnée des meilleurs joueurs | league-v4 `challengerleagues/by-queue`, `grandmasterleagues`, `masterleagues` (1 appel chacun, ~300 à 700 entrées) | 3 par région et par file, rafraîchi 1 fois/heure | Données publiques de rang ; pas de restriction particulière | S | Partiel (le crawler lit league-exp-v4 pour la base, rien n'est publié) |
| 12 | Classement jusqu'à Diamant/Émeraude (pagination) | Ladder complet d'une division | league-exp-v4 `entries/{queue}/{tier}/{division}?page=` | 1 par page (200 entrées) | `league-exp` : disponible sur la clé actuelle, **(à vérifier)** pour clé de production | S | Oui, côté crawler |
| 13 | Classement multi-régions | Comparer EUW, KR, NA... | Mêmes endpoints sur chaque plateforme (`kr`, `na1`...) | x nombre de régions (quota par région distinct) | Clé personnelle : limites par région ; toujours officiel | M | Non (idée « Corée » déjà validée dans la passation) |
| 14 | Classement par champion (maîtrise/winrate) | Meilleurs joueurs d'un champion | champion-mastery-v4 `top` n'existe que par joueur ; pas de classement global d'API : à bâtir depuis notre base | 0 à froid si base maison | Pas d'endpoint officiel de « top global d'un champion » | L | Non |
| 15 | Rang d'un ami (comparaison) | Voir où se situe un ami (classement privé) | account-v1 + league-v4 by-puuid | 2 par ami | RAS | S | Partiel (profils d'amis) |
| 16 | Comptes suivis / favoris | Liste de Riot IDs sauvegardés (soi-même, amis, pros) | Local à l'appli ; account-v1 à l'ajout (1) | 1 à l'ajout | Données personnelles : stockage local, pas de collecte inutile | S | Non |
| 17 | Alerte « ton ami est en partie » | Notifier quand un suivi lance une partie | spectator-v5 `by-summoner` par suivi, toutes les 1-2 min | N suivis x 30-60 appels/h chacun ; pour 20 suivis à 2 min = 600 appels/h, soit 10 appels/2 min | Ne pas faire de surveillance de masse ; limiter le nombre de suivis | M | Non |
| 18 | Alerte « LP/rang changé » | Notifier promotion, descente | league-v4 by-puuid par suivi à intervalle long (10-30 min) | 20 suivis / 15 min = 80 appels/h | RAS | S | Partiel (relevé LP existant) |
| 19 | Notifications système | Toast Windows (partie trouvée, fin de partie, alerte suivi) | Aucun appel Riot ; plugin Tauri notification | 0 | Pas d'overlay en jeu : les toasts système restent hors de l'écran de jeu | S | Non (zone de notification et mises à jour existent) |
| 20 | Parties vedettes | Liste de parties à haut niveau en direct | spectator-v5 `featured-games` (1 appel, ~5 parties) | 1 par rafraîchissement | RAS | S | Non |
| 21 | Suivi de joueurs pros | Liste de pros avec leurs comptes, rang, partie en cours | Aucune liste officielle des comptes pros ; liste maison de Riot IDs saisis à la main (account-v1) + league-v4 + spectator-v5 | 2 par pro à l'ajout, puis comme #17-18 | Associer un compte à une identité réelle = donnée personnelle ; n'afficher que des comptes publiquement revendiqués, avec retrait sur demande. Aucune source tierce non officielle | M | Non |
| 22 | Suivi de streamers | Savoir si un suivi est en live sur Twitch et en partie | Riot : comme #21 ; Twitch : API Twitch (hors Riot, officielle de Twitch, clé séparée) | idem #21 + quota Twitch séparé | Twitch n'est pas Riot : faisable mais hors règle « API Riot seulement » si stricte ; **à valider avec le propriétaire** | L | Non |
| 23 | Esports : calendrier/résultats LoL | Matchs à venir, scores, ligues | **Aucun endpoint dans l'API Riot officielle** de développeur. Les données esports passent par l'API lolesports non documentée (hors portail développeur) | n/a | **Non officielle : exclue par la règle du projet.** Alternatives acceptables : lien vers le site officiel lolesports.com ouvert dans le navigateur, sans extraction de données | L / exclu | Non |
| 24 | Parties de tournoi / codes | Créer et suivre un tournoi privé entre amis | tournament-v5 (clé de production Riot requise) | variable | Clé de production demandée à Riot, inaccessible avec la clé personnelle **(à vérifier)** | L | Non |
| 25 | Revoir/rejouer une partie (spectateur) | Lancer le spectateur du client pour regarder un suivi | Pas d'API publique pour lancer ; lien interne du client **(à vérifier)** | 0 | Pas d'automatisation de l'interface du client | L / exclu | Non |
| 26 | Historique des parties vues / « déjà croisé » | Savoir si un joueur a déjà été croisé | Base maison issue de `history` | 0 | Données de joueurs : conserver peu de temps, localement | M | Non |

## Contraintes de quota à respecter

- Écran « partie en cours » à froid : 1 spectator + 10 league by-puuid = 11 appels (moins de 2 s sur le plafond 20/s) ; avec maîtrise = 21 appels ; avec séries/stats des 10 joueurs = jusqu'à 80 appels, soit les 80 % du plafond de 2 minutes : à éviter en bloc.
- Règle de conception : chargement progressif (rang d'abord, maîtrise ensuite, séries à la demande), cache serveur 2-10 minutes par puuid, et tous les appels via le limiteur existant avec priorité joueur.
- Surveillance de suivis (alertes) : budget fixe de 10 appels/2 min maximum, planifié dans le limiteur en priorité basse, sous le crawler pour les alertes de LP, au-dessus pour les alertes de partie.
- Un spectator-v5 renvoie 404 quand le joueur n'est pas en partie : à compter comme appel mais à mettre en cache négatif 60 s.

## Interdits et pièges à garder en tête

- Pas d'overlay en jeu ; pas de lecture mémoire ; pas d'API non officielle (donc pas de lolesports non documenté, pas de scraping).
- La politique générale de Riot interdit entre autres les « data brokers » (revendre ou relayer les données à un tiers) : le serveur de HPL ne doit servir que le cercle d'amis, clé d'accès activée.
- Aucune fonction ne doit donner un avantage en partie qui ne soit pas visible dans le jeu (timers de sorts adverses, informations de brouillard de guerre) **(à vérifier sur la politique Lol)**.
- Pas d'affichage nominatif d'un pro sans consentement/identité publique ; liste maison modifiable et supprimable.
- Chaque point « à vérifier » doit être relu sur developer.riotgames.com avant implémentation.

## Priorisation proposée

**P1 (quota faible, valeur forte, cœur de la phase 3)**
1. #1 + #2 : détecter la partie via LCU (0 appel), spectator-v5 en secours pour un ami. S, 1-2 appels.
2. #3 : rang/LP des 10 joueurs, chargé progressivement, avec cache serveur. M, 10 appels.
3. #4 + #6 : maîtrise et « première partie sur ce champion ». S, 10 appels.
4. #16 : comptes suivis locaux (amis + soi). S.
5. #19 : notifications système (partie trouvée, fin de partie). S, 0 appel.

**P2 (valeur moyenne, dépend de la base ou du quota)**
6. #7 : matchups de lane depuis la base maison (0 appel). M.
7. #5 : séries de victoires/défaites (réutilise `history`). M.
8. #11 : classement Challenger/Grandmaster/Maître d'EUW, rafraîchi 1 fois/h. S, 3 appels/h.
9. #17 et #18 : alertes d'amis (partie, rang), budget borné. M.
10. #10 : récap de fin de partie. S.
11. #8 : rôle probable. M.

**P3 (plus tard, plus lourd)**
12. #13 : multi-régions (aligné avec l'idée Corée déjà validée). M.
13. #20 : parties vedettes. S.
14. #21 : pros suivis par liste maison, avec réserve éthique. M.
15. #14 : classement par champion depuis la base. L.
16. #26 : « déjà croisé ». M.

**Exclu ou à trancher avec le propriétaire**
- #9 chronomètres/cooldowns adverses (politique + règle anti-overlay) ; #23 esports via lolesports non officiel (règle API officielle) ; #25 lancement du spectateur ; #24 tournoi (clé de production) ; #22 Twitch (hors API Riot, décision propriétaire).

## Résumé (10 lignes)

1. 26 fonctions inventoriées sur partie en cours, classements, suivis, pros/streamers, esports.
2. HPL n'a aucun appel spectator-v5 ni gameflow, ni classement publié ni comptes suivis ; il a déjà league-v4/by-puuid, league-exp-v4 (crawler), profil, historique, courbe de LP, limiteur à réserve joueur.
3. Écran de partie : 11 appels à froid (rang des 10), 21 avec maîtrise, jusqu'à 80 avec séries : chargement progressif et cache serveur obligatoires.
4. Détecter la partie par le client local (LCU) coûte 0 appel ; spectator-v5 sert aux amis.
5. Classements Challenger/GM/Maître : 3 appels par région et par heure, très faible coût.
6. Alertes d'amis/rangs : budget borné à environ 10 appels/2 min, priorité basse.
7. Matchups et rôles probables : 0 appel Riot, tout depuis la base maison.
8. Esports : aucun endpoint officiel dans l'API développeur ; lolesports non documenté exclu par la règle ; au mieux un lien externe.
9. Exclus : chronomètres/sorts adverses (politique + overlay), lancement du spectateur, tournoi (clé de production).
10. Points à vérifier sur developer.riotgames.com avant codage : clé spectator (puuid vs ID), disponibilité de league-exp hors clé perso, politique exacte sur timers.
