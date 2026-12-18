# Recherche : appli de bureau et outils autour du client

Périmètre : fonctions d'un compagnon de bureau (type dpm.lol / op.gg desktop / Mobalytics / U.GG / Blitz), décrites en tant que **fonctionnalités uniquement** (aucun nom, visuel, texte ni donnée de concurrent). dpm.lol répond 403 : l'inventaire se base sur les fonctions publiquement connues de ce type d'appli.

## Règles de conformité appliquées

- **OK** : endpoints LCU locaux (lockfile + WebSocket), API Riot officielle, actions que le joueur pourrait faire à la main dans le client (importer une page de runes, un set d'objets).
- **Interdit** : overlay en jeu, lecture mémoire, automatisation de jeu (rien qui joue à la place du joueur pendant la partie).
- **Zone grise à écarter par défaut** : l'acceptation automatique de la partie (`ready-check/accept`) est répandue chez les concurrents et tolérée en pratique, mais elle automatise une action de jeu. Elle est donc classée « optionnel, désactivé par défaut, à valider avec le propriétaire ». Même logique pour tout pick/ban automatique : HPL propose, le joueur clique.
- Note : l'API LCU n'est pas documentée officiellement par Riot, mais son usage local par des applis tierces est toléré tant qu'on respecte les règles ci-dessus. HPL l'utilise déjà (lockfile, WebSocket).

## État actuel de HPL (constaté dans le code)

- LCU utilisé : `/lol-champ-select/v1/session` (+ abonnement WebSocket `OnJsonApiEvent_lol-champ-select_v1_session`), `/lol-champ-select/v1/session/my-selection`, `/lol-perks/v1/pages` et `/pages/{id}` et `/inventory`, `/lol-item-sets/v1/item-sets/{summonerId}/sets`, `/lol-ranked/v1/current-ranked-stats`, `/lol-summoner/v1/current-summoner`.
- Coque Tauri 2 : zone de notification (clic = afficher la fenêtre, fermer = masquer), instance unique, démarrage avec Windows (`--autostart`), mises à jour auto signées (vérification périodique + bannière), installateur NSIS (français, `currentUser`), cible unique `nsis`.
- Réglages existants : adresse + clé du serveur, import auto on/off, touche de Flash (D/F), lancement au démarrage, rang des stats (Auto ou fixe), Riot ID.
- Écrans : Sélection, Profil, Historique, Réglages. Interface en français uniquement, thème Lavande unique.
- Backlog non coché lié à cette zone : import auto ARAM / aveugle (`locked` jamais vrai sans action de pick), backoff de reconnexion, tests orchestrateur, tests bridge UI, tests de connexion, mises à jour (déjà livrées en pratique : l'élément reste coché « à faire » dans le fichier, à nettoyer), échec de suppression d'une ancienne page de runes.

## Tableau des fonctionnalités

Légende « HPL l'a ? » : Oui / Partiel / Non. Complexité : S (< 1 jour), M (quelques jours), L (une semaine ou plus ou dépendance externe).

| # | Fonction | Ce que ça fait | Endpoint LCU / source | Conformité Riot | Cplx | HPL l'a ? |
|---|---|---|---|---|---|---|
| 1 | Import auto des runes | Crée/remplace une page « HPL · … » avec les runes recommandées dès le pick verrouillé | `GET/POST/PUT/DELETE /lol-perks/v1/pages`, `/lol-perks/v1/inventory` | OK (action manuelle équivalente) | M | **Oui** (reste : échec de DELETE d'une ancienne page ne doit pas tout annuler) |
| 2 | Import auto des sorts d'invocateur | Applique les deux sorts, Flash sur la touche choisie | `PATCH /lol-champ-select/v1/session/my-selection` | OK | S | **Oui** (touche D/F) |
| 3 | Set d'objets | Crée un set d'objets (début, cœur, bottes, situationnels) lié au champion | `PUT /lol-item-sets/v1/item-sets/{summonerId}/sets` | OK | M | **Oui** (sets par rôle/rang : à enrichir avec blocs situationnels) |
| 4 | Import en ARAM / Arena / aveugle | Même import quand il n'y a pas d'action de pick (champion assigné, échange, reroll) ; builds dédiés par mode | `session` : `myTeam[].championId`, `benchEnabled`, `gameId`/mode via `/lol-gameflow/v1/session` | OK | M | **Non** (backlog : `locked` jamais vrai ; builds ARAM/Arena = phase 5) |
| 5 | Détection du mode / de la file | Savoir si l'on est en classée, normale, ARAM, Arena, pour adapter stats et import | `GET /lol-gameflow/v1/session`, abonnement `OnJsonApiEvent_lol-gameflow_v1_gameflow-phase` | OK | S | **Non** (seul le topic champ-select est abonné) |
| 6 | Statut du client dans l'appli | Afficher « client fermé / connecté / en lobby / en sélection / en partie » | `lol-gameflow/v1/gameflow-phase`, état de la WebSocket | OK | S | **Partiel** (connexion client oui, phases non) |
| 7 | Accepter la partie automatiquement | Clique « Accepter » dans les ~secondes du ready-check | `POST /lol-matchmaking/v1/ready-check/accept` | **Zone grise** : automatise une action ; option off par défaut, validation propriétaire, ou à remplacer par une simple notification « partie trouvée » | S | **Non** |
| 8 | Notification « partie trouvée » | Alerte système quand le ready-check apparaît (fenêtre cachée ou en jeu) | `OnJsonApiEvent_lol-matchmaking_v1_search` / `ready-check` | OK (information seule) | S | **Non** |
| 9 | Choix de pick assisté | Suggère des champions selon rôle assigné, alliés déjà pris, contres de l'adversaire de lane (affichage dans l'appli, pas de clic auto) | `session` : `myTeam`, `theirTeam`, `assignedPosition`, `actions` + stats serveur matchups | OK (aide à la décision, pas d'automatisation) | L | **Non** (phase 3/4) |
| 10 | Suggestions de ban | Propose des bans selon winrate/banrate du rang et la maîtrise du joueur | `session.bans`, `actions` type `ban` + stats serveur ; maîtrise via API Riot officielle `champion-mastery` | OK (l'utilisateur clique) | M | **Non** |
| 11 | Notes de lobby (rang/winrate des 5 alliés, flags) | À la sélection : rang, winrate récent, champion favori, séries de chaque allié ; indices de smurf/otp | `session.myTeam[].puuid` -> serveur (`/v1/profile`) ; en lobby : `/lol-lobby/v1/lobby` | OK (données Riot officielles, sans overlay) | L | **Non** (phase 3) |
| 12 | Notes personnelles sur un joueur | Annotation locale (« toxique », « bon duo ») rappelée quand on le recroise | stockage local ; PUUID via `/lol-champ-select` ou fin de partie | OK (données perso, stockées localement) | M | **Non** |
| 13 | Rappel des sorts / minuteurs | Minuteurs de sorts ennemis, objectifs | Nécessiterait lecture de l'état de jeu en direct (overlay ou Live Client Data) | **Hors périmètre** : overlay en jeu interdit par le cadrage HPL | - | **Exclu** |
| 14 | Récap de fin de partie | Écran après partie : KDA, LP gagnés, comparaison au rang | `/lol-gameflow/v1/gameflow-phase = EndOfGame` + API Riot match v5 | OK | M | **Non** (phase 6) |
| 15 | Statut de rang / LP dans l'appli | Rang, LP, séries au démarrage | `/lol-ranked/v1/current-ranked-stats` | OK | S | **Oui** (utilisé pour le rang Auto) |
| 16 | Réglages complets | Import auto, touche Flash, rang des stats, serveur, Riot ID | fichier `settings.json` local | OK | S | **Oui** |
| 17 | Réglages avancés d'import | Choix de ce qui s'importe (runes seules, sorts seuls, objets seuls), nom de page, mode de build (WR max / pick le plus joué) | local | OK | S | **Non** (tout ou rien) |
| 18 | Raccourci d'import manuel / bouton « réimporter » | Relancer l'import sur le champion survolé | commande Tauri `Refresh` existante dans l'orchestrateur | OK | S | **Partiel** (orchestrateur `Refresh` présent, bouton à confirmer) |
| 19 | Démarrage avec Windows | Lancement au login, en arrière-plan | `tauri-plugin-autostart` | OK | S | **Oui** |
| 20 | Zone de notification | Icône, clic = ouvrir, fermer = réduire | Tauri tray | OK | S | **Oui** (menu clic droit : Ouvrir / Import auto / Quitter à ajouter) |
| 21 | Instance unique | Une seule appli active | plugin single-instance | OK | S | **Oui** |
| 22 | Thèmes | Clair/sombre, accent, thème système | local (CSS) | OK | S | **Non** (Lavande unique) |
| 23 | Langues FR/EN | Interface traduite, noms de champions/objets/runes dans la langue du client | `/riotclient/region-locale` ou `/lol-i18n`, Data Dragon par locale | OK | M | **Non** (FR en dur ; `static_data.rs` à vérifier côté locale) |
| 24 | Mises à jour automatiques | Détection, téléchargement signé, installation, bannière | `tauri-plugin-updater` + Releases GitHub | OK | M | **Oui** (périodique + bannière) |
| 25 | Journal des nouveautés après mise à jour | Afficher « quoi de neuf » après installation | marqueur déjà présent (`take_show_marker`) | OK | S | **Partiel** (la fenêtre s'affiche, contenu à ajouter) |
| 26 | Export / partage d'images | Capture d'un build, d'une page de profil, d'un récap en PNG à partager | rendu local (canvas / html -> PNG), API Tauri pour presse-papier / fichier | OK (aucune donnée tierce) | M | **Non** |
| 27 | Copier / partager un lien de profil ou de build | Lien vers une page web HPL | nécessiterait un site web ; ou copie texte | OK | S (texte) / L (site) | **Non** |
| 28 | Installateur | Installeur Windows, mises à jour, désinstallation propre | NSIS (Tauri bundle) | OK | M | **Oui** (français, currentUser) ; reste : signature de code Windows |
| 29 | Mac / Linux | Version appli sur macOS / Linux | LCU identique (lockfile) ; Tauri multi-plateforme ; autostart déjà prévu `MacosLauncher` | OK (client LoL macOS existant ; Linux non officiel) | L (Mac) / hors périmètre (Linux) | **Non** (cible `nsis` seule, CI Windows) |
| 30 | Robustesse de la connexion | Reconnexion, backoff si le client clignote, détection de changement de compte | `connection.rs` (WebSocket) | OK | S | **Partiel** (reconnexion oui ; backoff au backlog) |
| 31 | Diagnostic / export de logs | Bouton « copier les infos de diagnostic » pour le support | local | OK | S | **Non** |
| 32 | Lien de communauté / retour | Bouton signaler un bug (GitHub issue préremplie) | local | OK | S | **Non** |

## Lacunes réelles par rapport au cœur du métier de l'appli

1. L'import fonctionne seulement quand un pick est « complété » : ARAM, aveugle, Arena (et mode de jeu) ne déclenchent rien.
2. Seul le topic champ-select est écouté : aucune notion de phase de jeu (lobby, file, partie trouvée, en partie, fin de partie). C'est le socle de presque tout le reste (notifications, récap, notes de lobby).
3. Aucune aide à la décision à l'écran (pick/ban/contres) : les données serveur existent en partie (stats, profils) mais ne sont pas reliées à l'équipe en sélection.
4. Pas d'internationalisation, un seul thème.
5. Distribution : Windows seul, installateur non signé (avertissement SmartScreen possible).

## Priorisation proposée

**P0 — socle et correctifs (S, gros effet)**
1. Abonnement à `gameflow-phase` + statut visible (lignes 5, 6). Débloque tout le reste.
2. Import auto ARAM / aveugle (ligne 4, backlog existant), avec détection du mode.
3. Backoff de connexion + échec de DELETE de page non bloquant (lignes 1, 30, backlog existant).
4. Nettoyer BACKLOG.md (élément « Mises à jour » déjà livré) et ajouter un menu clic droit sur l'icône (ligne 20).

**P1 — valeur joueur visible (S à M)**
5. Notification « partie trouvée » (ligne 8), en alternative conforme à l'acceptation auto ; l'acceptation auto reste optionnelle et à valider (ligne 7).
6. Réglages d'import granulaires + bouton « réimporter » (lignes 17, 18).
7. Langues FR/EN (ligne 23) et thèmes clair/sombre (ligne 22) : à faire tôt car chaque nouvel écran ajoute du texte à traduire.
8. Récap de fin de partie (ligne 14) sur la phase EndOfGame.

**P2 — aide à la décision (M à L, dépend de la base serveur remplie)**
9. Notes de lobby sur les 5 alliés en sélection (ligne 11), puis suggestions de ban (ligne 10), puis pick assisté avec contres (ligne 9).
10. Builds ARAM / Arena dédiés (phase 5).
11. Notes personnelles sur un joueur (ligne 12).

**P3 — finition et distribution**
12. Export d'images (ligne 26), diagnostic et signalement (lignes 31, 32), « quoi de neuf » (ligne 25).
13. Signature de code Windows (ligne 28).
14. macOS (ligne 29) : à n'envisager que si des amis en ont besoin (CI macOS, notarisation Apple). Linux : non, client LoL non supporté.

**Exclus définitivement** : minuteurs de sorts / rappels en jeu (overlay ou lecture de l'état de jeu), tout clic automatique pendant la partie, tout pick/ban automatique.
