# Backlog HPL — amélioration continue

Une session automatique prend chaque nuit **le premier élément non coché** de la section « À faire » (dans l'ordre), l'implémente sur une branche `improve/<sujet>`, ouvre une Pull Request et la fusionne dans `main` si les portes (fmt, clippy, tests, build UI) et la relecture sont vertes (autorisé par le propriétaire).

Ajoute tes idées ou les bugs rencontrés en jouant en haut de « À faire » pour qu'ils passent en premier. Format : `- [ ] **Titre court** — description, où ça se passe, ce qui est attendu.`

## Règles pour les agents

- Une seule PR d'amélioration ouverte à la fois : s'il en existe déjà une (branche `improve/…`), ne rien faire.
- Respecter les contraintes globales du plan `docs/superpowers/plans/2026-12-17-hpl-phase1.md` (préfixe `HPL · `, clé Riot jamais dans le code/les logs/les tests, textes UI en français, palette Lavande, `cargo fmt`, `clippy -D warnings`, pas d'`unwrap`/`expect` hors tests et démarrage, erreurs `thiserror`, uniquement les endpoints LCU officiels).
- TDD : test qui échoue → implémentation → test qui passe. Tous les tests (`cargo test --workspace`, `npm test` dans `app/ui`) restent verts.
- Une relecture indépendante par un second agent avant d'ouvrir la PR.
- Cocher l'élément dans ce fichier dans la même PR, avec le numéro de PR.
- Fusion dans `main` uniquement via une PR dont toutes les portes et la relecture sont vertes (jamais de force-push). Ne jamais toucher aux secrets ni au serveur / PC de l'utilisateur, ne jamais créer de Release à la main (la CI publie quand la version monte).

## À faire

- [x] **Index SQL et `patches()`** — `crates/server/src/db.rs` : ajouter les index manquants (`matches(patch)`, `bans(champion_id)` ou équivalents selon le schéma), mettre en cache la liste des patchs connus au lieu du scan UNION à chaque requête, purger les matchs « vus » sans patch au-delà de `MATCH_LOOKBACK_DAYS`. Test de non-régression + mesure avant/après dans la PR.
- [x] **rusqlite hors du runtime async** — `crates/server/src/http.rs` : exécuter les requêtes SQLite des handlers dans `spawn_blocking` ; purger le cache de stats des patchs qui ne sont plus courants/précédents. (P0-03 : handlers HTTP ; la purge du cache de stats et les services joueur restent, voir ci-dessous)
- [x] **Suite de « rusqlite hors du runtime »** — `crates/server/src/player/service.rs` : `/profile` et `/history` appellent encore `Repo` depuis des services async (à passer par `spawn_blocking`) ; `http/stats.rs` : purger le cache de stats des patchs qui ne sont plus courants/précédents. ROADMAP P0-13.
- [x] **Échec de suppression d'une ancienne page HPL** — `crates/lcu/src/importer/runes.rs` : un DELETE raté d'une ancienne page `HPL · ` ne doit pas annuler tout l'import des runes ; logguer et continuer. Test avec le faux LCU.
- [x] **Import auto en ARAM / partie à l'aveugle** — `crates/lcu/src/champselect.rs` : sans action de pick, `locked` n'est jamais vrai. Considérer « champion assigné et aucune action pick pour le joueur » comme verrouillé (après un court délai) pour déclencher l'import auto. Tests sur des sessions réalistes.
- [x] **Backoff si la connexion au client clignote** — `crates/lcu/src/connection.rs` : si la WebSocket se ferme juste après l'ouverture plusieurs fois de suite, espacer les tentatives (backoff plafonné) au lieu d'un cycle Connected/Disconnected toutes les 3 s.
- [x] **Comparaison de la clé d'accès en temps constant** — `crates/server/src/http.rs` (`require_key`) : à faire avant toute exposition du serveur hors du réseau local.
- [x] **Tests manquants côté orchestrateur** — `crates/lcu/src/orchestrator.rs` : `Refresh` reçu pendant un fetch en cours (l'ancien résultat est ignoré), échange de champion pendant un import en cours (`[103, 61]`, jamais deux imports en parallèle), repli `isActive` seul pour la page courante.
- [x] **Tests UI plus stricts** — `app/ui` : vérifier les espaces insécables exacts (`"52,4\u00a0%"`, `"18\u202f402"`), et tester le mapping du bridge Tauri (noms de commandes, forme des arguments, `hpl://state`) avec `@tauri-apps/api` mocké.
- [x] **Marges temporelles des tests de connexion** — `crates/lcu/tests/connection.rs` : rendre le test de reconnexion robuste à une CI chargée (marge plus large ou attente basée sur un événement) sans perdre ce qu'il prouve.

## Fait

<!-- Les éléments cochés sont déplacés ici avec le numéro de PR. -->

- [x] **Priorité du joueur sur le crawler** — le limiteur Riot partagé réserve 30 % de chaque fenêtre (20/1 s, 100/2 min) aux requêtes interactives, le crawler s'étale à 70 % au plus ; le crawler et le rafraîchissement des LP cèdent la place tant qu'une requête d'un joueur attend. (branche `improve/phase2-profile`)
- [x] **Profil serveur** — `GET /v1/profile/{nom}/{tag}` : compte, niveau, icône, rangs solo/flex, champions les plus joués et forme sur les 20 dernières parties ; 404 français si inconnu ; cache 2 min. (branche `improve/phase2-profile`)
- [x] **Historique serveur** — `GET /v1/history/{puuid}?start=&count=` (10 par défaut, 20 max), toutes files, dix joueurs par partie ; parties gardées en base sous forme compacte (jamais par le crawler), 30 jours ; cache 2 min. (branche `improve/phase2-profile`)
- [x] **Courbe de LP** — relevé solo/duo à chaque profil consulté (sans doublon à moins de 10 min) et toutes les 30 min pour les joueurs vus ces 7 derniers jours ; `GET /v1/lp/{puuid}`. (branche `improve/phase2-profile`)
- [x] **Mon Riot ID** — lu sur `/lol-summoner/v1/current-summoner` quand le client est ouvert, sinon réglage « Mon Riot ID » (Nom#TAG) dans Réglages. (branche `improve/phase2-profile`)
- [x] **Écran Profil** — icône, Riot ID, niveau, cartes de rang solo/flex (blason dessiné), courbe de LP en SVG, champions les plus joués, recherche « Riot ID d'un ami » et retour à mon profil. (branche `improve/phase2-profile`)
- [x] **Écran Historique** — 20 dernières parties (victoire / défaite atténuée / annulée, KDA, CS/min, objets, durée, « il y a 2 h »), détail des deux équipes au clic, « Charger plus ». (branche `improve/phase2-profile`)

- [x] **Stats par rang** — le serveur explore tous les rangs (Fer à Challenger, paliers explorés à tour de rôle avec des poids : Diamant et au-dessus = 50 % des joueurs explorés, voir `TIER_WEIGHTS`), garde le rang de chaque partie (base existante migrée : Diamant) et filtre `GET /v1/stats/{id}?tier=` (`ALL`, `SILVER` … `MASTER`, « ce rang et au-dessus », `DIAMOND` par défaut). Réglages > « Rang des stats » : Auto (rang solo/duo lu sur `/lol-ranked/v1/current-ranked-stats` ; tranche bornée au palier du joueur et à celui juste au-dessus, `&max=`, ex. Argent–Or ; Diamant+ et Maître+ en haut) ou une tranche fixe (« X et au-dessus ») ; l'en-tête affiche la tranche utilisée. (branche `improve/elo-brackets`)

- [x] **Corps du PUT de page de runes** — `crates/lcu/src/importer/runes.rs` : quand il n'y a plus de slot libre, la page courante est remplacée par `PUT /lol-perks/v1/pages/{id}` avec un corps partiel. Envoyer l'objet page complet (repartir de la page GET et remplacer `name`, `primaryStyleId`, `subStyleId`, `selectedPerkIds`, `current`) pour coller à ce que le vrai client attend. Garder le comportement « en cas d'échec la page reste intacte ». (PR #2)

- [x] **Mises à jour de l'appli** — `tauri-plugin-updater` + Releases GitHub : vérification 20 s après le lancement puis toutes les 6 h, bannière, installation signée (`latest.json` publié par la CI). Vérifié dans `app/src-tauri/src/updater.rs` et `tauri.conf.json`. (v0.3.0)
