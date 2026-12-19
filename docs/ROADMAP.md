# Feuille de route HPL

Objectif : reprendre les **fonctionnalités** d'un compagnon League of Legends complet
(accueil, profil, historique, méta, page champion, partie en cours, après-partie, autres
modes, classements, outils d'appli). Jamais le nom, le visuel, les textes ni les données
d'un concurrent. API Riot **officielle** et endpoints LCU officiels seulement. Pas
d'overlay en jeu, pas de lecture mémoire, rien qui joue à la place du joueur.

Mode d'exécution : agents Sonnet par tâche, relus et coordonnés par l'architecte — voir
[`AGENTS.md`](AGENTS.md). Chaque phase livrée part en Release (`vX.Y.Z`) et est proposée
par la mise à jour auto.

## Ce qui est livré (v0.3.0, dans `main`)

- [x] Détection de la sélection, import auto runes / sorts / set d'objets, bouton « Réimporter »
- [x] Serveur de stats maison : crawl **en continu** de l'API Riot (EUW1, solo/duo 420, tous rangs), interface Lavande
- [x] Stats par rang (filtre `tier=` + `max=`, réglage « Rang des stats » Auto/fixe)
- [x] Mises à jour automatiques de l'appli (`tauri-plugin-updater`, vérification toutes les 6 h, bannière, Release signée par la CI)
- [x] Profil : rang solo/flex, LP, winrate, champions les plus joués (10 dernières parties), forme récente
- [x] Historique des parties + détail des 10 joueurs (KDA, CS, or, dégâts, objets, sorts, clé de voûte)
- [x] Courbe de LP (relevé à chaque profil consulté + toutes les 30 min pour les joueurs vus depuis 7 jours)
- [x] Profils des amis (recherche par Riot ID)
- [x] Limiteur Riot partagé : 30 % de chaque fenêtre réservés aux requêtes joueur

## Faits vérifiés dans le code (base de toute estimation)

Les quatre rapports de `docs/research/` ont été écrits de mémoire (dpm.lol répond 403,
portail Riot non consulté). Corrections après lecture du code au 18/12 :

| Sujet | Rapport | Réalité dans le code |
|---|---|---|
| Récolte des parties | — | **Continue** : `Crawler::run` boucle sans fin (seed des divisions toutes les 6 h, purge quotidienne, sinon un joueur après l'autre, pause 30 s s'il n'y a plus de joueur). Par joueur : ses 20 dernières parties solo/duo des 7 derniers jours (`MATCH_LOOKBACK_DAYS`). |
| Matchups / synergies | « adversaire non stocké, re-crawl nécessaire » (meta-champions) | **Faux.** `builds` garde les **10 joueurs** de chaque partie (`extract_builds` itère tous les participants ; base locale : 21 479 lignes pour 2 148 parties) avec `role` et `win`. Adversaire de lane = même `match_id`, même `role`, `win` opposé ; allié = même `win`. Calculable **sans re-crawl**. Une colonne `team_id` reste souhaitable (P2-03). |
| Débit du crawler | « 60 000-70 000 parties/jour » (meta-champions) | **Surévalué ×2,5.** Chaque partie retenue coûte **2 appels** (`match` + `timeline`, toujours pris) ; chaque joueur 1 appel `ids` ; une partie hors 420 ou hors patch coûte quand même 1 appel. À 70 appels/2 min : **≤ 24 000 parties/jour** en théorie, nettement moins en pratique. À mesurer (P2-05) avant de promettre des matchups fiables. |
| Évolution par patch | « vérifier la purge » | **Bloquant.** `Crawler::cycle` appelle chaque jour `delete_patches_except([courant, précédent])`. Aucun patch plus ancien n'existe → P2-02. Le patch précédent, lui, est disponible : suffisant pour « en hausse / en baisse » (P3). |
| Coût d'un profil | « profil neuf = 3 appels » (profil-historique) | **Faux : 14 à froid** (account + summoner + league + ids + jusqu'à 10 parties). Page d'historique : 1 + 10. Parties déjà en `match_summaries` = 0. |
| Contenu stocké d'une partie d'historique | — | KDA, CS, or, dégâts infligés, objets, sorts, clé de voûte, style secondaire, rôle, équipe, durée, file, remake. Ni vision, ni dégâts subis, ni soins, ni objectifs. Gardée 30 jours (`SUMMARY_KEEP_MS`). |
| Réimport manuel | « à confirmer » (appli-outils) | **Existe** : commande `import_now`, bouton dans `Selection.tsx`. |
| Mises à jour | non coché au BACKLOG | **Livré** (`app/src-tauri/src/updater.rs`). Coché dans BACKLOG. |
| LCU écouté | — | Un seul sujet WebSocket : `OnJsonApiEvent_lol-champ-select_v1_session`. Aucun `gameflow`, `lobby`, `matchmaking`, `end-of-game`. L'appli ne sait pas si on est en partie. |
| API Riot utilisées | — | league-exp-v4 (seed), match-v5 ids/match/timeline, account-v1, summoner-v4, league-v4 by-puuid. Aucun spectator, champion-mastery, challenges, champion-v3. |
| Multi-région | « absent » | Partiel : `PLATFORM`/`REGIONAL` en variables d'env. ; une région par serveur ; aucune colonne région. |
| Dette du BACKLOG | — | Toujours à faire (vérifié) : DELETE de page bloquant (`runes.rs`, `?` ligne 30), pas de `spawn_blocking`, clé comparée avec `==`, pas de backoff WebSocket, pas d'index `bans(champion_id)`, `patches()` en UNION à chaque appel. |

**Toujours invérifiés** (l'agent lit developer.riotgames.com avant de coder la tâche et le
note dans son compte-rendu) : spectator-v5 indexé par PUUID ; `featured-games` encore
servi ; `lol-challenges-v1` sur clé perso ; politique exacte sur les infos en sélection
classée (noms masqués : HPL ne doit **jamais** dé-anonymiser) ; `league-exp-v4` sur une
future clé de production ; forme réelle des endpoints LCU `/lol-gameflow/v1/*`,
`/lol-end-of-game/v1/eog-stats-block`, `/lol-matchmaking/v1/ready-check` (l'API LCU n'est
pas documentée par Riot : capturer un vrai payload en fixture).

## Lecture des tâches

`Pn-mm` · objectif · **Fichiers** (propriété exclusive, voir AGENTS.md) · **Dép.** · taille
S (< 1 j) / M (2-4 j) / L (> 4 j) · **Riot** = appels par action utilisateur à froid
(« 0 » = base maison, LCU ou Data Dragon) · **OK si** = critères d'acceptation testables.

---

## Phase 0 — Dette et découpage pour le parallélisme

But : rendre possible le travail de plusieurs agents sans conflit. Aujourd'hui tout passe
par quelques gros fichiers (`shared/src/lib.rs` 872 l., `db.rs` 1 067 l., `http.rs`,
`orchestrator.rs` 1 533 l., `src-tauri/src/main.rs`, `App.tsx`).

- [x] **P0-01 Découper `hpl-shared` par domaine** — `lib.rs` ne garde que des `pub mod` + ré-exports ; modules `stats.rs`, `settings.rs`, `lcu_state.rs`, `catalog.rs`, `profile.rs` (existe). Aucun type modifié. **Fichiers** : `crates/shared/src/*`. **Dép.** : aucune. S. Riot 0. **OK si** : `git diff app/ui/src/generated` vide après `cargo test -p hpl-shared` ; gates verts.
- [x] **P0-02 Découper `db.rs` + migrations versionnées** — `db/mod.rs` (Repo, ouverture, `PRAGMA user_version`), `db/crawl.rs` (players/matches/bans/builds), `db/summaries.rs`, `db/lp.rs`, `db/migrations.rs` (une fonction par version ; remplace `ADDED_COLUMNS`). **Fichiers** : `crates/server/src/db*`. **Dép.** : aucune. M. Riot 0. **OK si** : test « base v0.3.0 → migrée » ; une 2ᵉ ouverture ne rejoue rien ; tests existants verts sans changer leur logique.
- [x] **P0-03 Router HTTP par domaine + SQLite hors runtime** (2 éléments du BACKLOG) — `http/mod.rs` (auth, assemblage), `http/stats.rs`, `http/player.rs` ; chaque module expose `fn routes() -> Router<AppDeps>`. Requêtes SQLite des handlers dans `spawn_blocking`. Clé comparée en temps constant. **Fichiers** : `crates/server/src/http*`, `lib.rs`. **Dép.** : P0-02. M. **OK si** : `tests/http.rs` verts ; test « mauvaise clé de même longueur → 401 » ; aucun appel `Repo` direct dans un handler async.
- [x] **P0-04 Coque Tauri et UI extensibles** — `src-tauri/src/commands/{selection,player,settings}.rs` ; UI : registre d'onglets `app/ui/src/tabs.ts` (id, clé de libellé, composant) pour qu'un écran = un fichier + une ligne ; `bridge.ts` découpé en `bridge/{core,player}.ts`. **Fichiers** : `app/src-tauri/src/**`, `app/ui/src/{App.tsx,bridge*,tabs.ts}`. **Dép.** : P0-01. M. **OK si** : `npm test`, `npm run build`, clippy Windows verts ; rien de visible ne change.
- [x] **P0-05 i18n (infrastructure, FR seul)** — textes UI via `t("cle")`, dictionnaire `app/ui/src/i18n/fr.ts`, erreurs serveur traduites depuis leur code (`ProfileErrorKind`, `StatsErrorKind`). À faire tôt : chaque écran suivant naît traduit. EN en P10-01. **Fichiers** : `app/ui/src/**` hors `generated`. **Dép.** : P0-04. M. **OK si** : test qui échoue si une chaîne française littérale apparaît dans un `.tsx` hors `i18n/` ; rendu identique.
- [x] **P0-06 Index SQL et liste des patchs en cache** (BACKLOG) — index `bans(champion_id)`, `builds(match_id, role)`, cache de `patches()` invalidé à l'arrivée d'un nouveau patch, purge des `matches` vus sans patch au-delà de `MATCH_LOOKBACK_DAYS`. **Fichiers** : `crates/server/src/db/crawl.rs`. **Dép.** : P0-02. S. **OK si** : test de non-régression + `EXPLAIN QUERY PLAN` utilisant l'index.
- [x] **P0-07 DELETE de page de runes non bloquant** (BACKLOG) — logguer et continuer. **Fichiers** : `crates/lcu/src/importer/runes.rs`, `crates/lcu/tests/importer.rs`. S. **OK si** : faux LCU, DELETE → 500, import réussi.
- [x] **P0-08 Backoff de reconnexion LCU** (BACKLOG, inclut les marges des tests de connexion) — 3 s → 30 s plafonné si la WebSocket tombe < 5 s après l'ouverture. **Fichiers** : `crates/lcu/src/connection.rs`, `crates/lcu/tests/connection.rs`. S. **OK si** : test avec `tokio::time::pause`.
- [x] **P0-09 Tests orchestrateur manquants** (BACKLOG) — `Refresh` pendant un fetch, échange de champion pendant un import, repli `isActive`. **Fichiers** : `crates/lcu/src/orchestrator.rs` (module `tests` seulement). S. (Repli `isActive` testé dans `crates/lcu/tests/importer.rs` via P0-07.)
- [x] **P0-10 Tests UI stricts** (BACKLOG) — espaces insécables exacts, mapping du bridge Tauri mocké. **Fichiers** : `app/ui/src/*.test.ts*`. **Dép.** : P0-04. S.
- [x] **P0-11 Police de l'interface** (demande du propriétaire 18/12 : l'actuelle ne lui plaît pas, la vouloir plus proche des compagnons modernes du genre) — aujourd'hui Inter Tight + JetBrains Mono (mono pour le logo et les chiffres). Passer à une sans-serif géométrique plus ronde et plus lisible (Manrope ou Plus Jakarta Sans, via `@fontsource`, embarquée, **aucune requête CDN**), chiffres tabulaires dans la même famille, mono réservé au code. Pas de copie d'un site concurrent : la police exacte de dpm.lol n'est pas vérifiable (site en 403), on vise le même esprit. Essayer 2 candidats, comparer par captures (`demo.html`), choisir et justifier. **Fichiers** : `app/ui/src/theme.css`, `main-styles.ts`, `index.html`, `package.json`/lock. **Dép.** : aucune (après P0-04 si possible, sinon en conflit léger sur `theme.css`). S. **OK si** : plus aucune référence à l'ancienne police, nombres alignés (tabular-nums), `npm test` et `npm run build` verts, captures avant/après jointes au compte-rendu.
- [x] **P0-12 Retirer le bandeau d'état en haut à droite** (demande du propriétaire : il ne l'aime pas) — le bloc « client connecté / patch / tranche de rang » disparaît ; le statut du client devient une **pastille colorée** (vert connecté, gris fermé, orange en reconnexion) avec info-bulle textuelle (accessible : `aria-label`, pas seulement la couleur) ; le patch et la tranche de rang passent dans **Réglages**. **Fichiers** : `app/ui/src/App.tsx`, `app/ui/src/components/Header.tsx`, `app/ui/src/screens/Settings.tsx`, `i18n/fr.ts`. **Dép.** : P0-04 (touche `App.tsx`). S. **OK si** : test UI pastille (3 états + info-bulle) ; patch et tranche visibles et modifiables dans Réglages ; plus aucune référence à l'ancien bandeau.
- [x] **P0-13 Suite de P0-03 : SQLite hors runtime côté joueur** (relecture de P0-03) — `/profile` et `/history` appellent encore `Repo` depuis des services async dans `player/service.rs` : passer ces accès par `spawn_blocking` ; purger le cache de `StatsService` des patchs qui ne sont plus courants/précédents. **Fichiers** : `crates/server/src/player/service.rs`, `crates/server/src/http/stats.rs`. **Dép.** : P0-03. S. Riot 0. **OK si** : aucun appel `Repo` direct dans un `async fn` de `player/` ; test « patch retiré → entrée de cache supprimée » ; `tests/http.rs` verts.

## Phase 1 — Socle client : phases de jeu (LCU, 0 appel Riot)

Débloque notifications, import ARAM/aveugle, écran de partie, récap, bascule auto de l'accueil.

- [x] **P1-01 Écoute du gameflow** — abonnement `OnJsonApiEvent_lol-gameflow_v1_gameflow-phase` (+ lecture initiale de `/lol-gameflow/v1/gameflow-phase` et `/lol-gameflow/v1/session` pour `queue.id`) ; `LcuState` gagne `phase` (Aucune/Lobby/Matchmaking/ReadyCheck/ChampSelect/InProgress/EndOfGame/`Other(String)`) et `queue_id`. **Fichiers** : `crates/lcu/src/{connection.rs,gameflow.rs(nouveau)}`, `crates/shared/src/lcu_state.rs`, `crates/lcu/tests/support/fake_lcu.rs`. **Dép.** : P0-01, P0-08. M. **OK si** : le faux LCU émet les phases et `LcuState` les suit dans l'ordre ; phase inconnue sans panique ; TS à jour. *Note de fusion : à recaler sur une capture LCU réelle (noms de phases, `queue.id`) ; aucune capture réelle à ce jour.*
- [x] **P1-02 Statut du client dans l'en-tête** (dans l'info-bulle de la pastille de P0-12, pas de bandeau) — « Client fermé / Accueil / En file / Partie trouvée / Sélection / En partie / Fin de partie ». **Fichiers** : `app/ui/src/components/Header.tsx`, `i18n/fr.ts` (clés `status.*`). **Dép.** : P1-01, P0-05, P0-12. S. **OK si** : test UI par phase. *Peut démarrer : P1-01 est fusionnée.* *Fusionnée (lot 3) : statut dans l'info-bulle de la pastille P0-12.*
- [x] **P1-03 Import auto en ARAM / aveugle** (BACKLOG) — champion assigné sans action pick du joueur = verrouillé après 2 s stables ; reroll/échange ARAM relance l'import. **Fichiers** : `crates/lcu/src/champselect.rs` (+ tests). **Dép.** : P1-01. M. **OK si** : sessions ARAM et aveugle réalistes → un seul import ; pas d'import sur simple survol en draft. *Note de fusion : délai de 2 s et détection « sans action de pick » à recaler sur une capture LCU réelle d'ARAM / partie à l'aveugle.*
- [x] **P1-04 Notification « Partie trouvée »** (décision : notification seule) — `tauri-plugin-notification` sur `ReadyCheck` quand la fenêtre est cachée ; aussi « Import fait ». Réglage on/off, activé par défaut. **Aucune acceptation automatique.** **Fichiers** : `app/src-tauri/src/{notify.rs(nouveau),Cargo.toml,capabilities/*}`, `crates/shared/src/settings.rs`, `app/ui/src/screens/Settings.tsx`. **Dép.** : P1-01, P0-04. S. **OK si** : test « transition vers ReadyCheck → 1 notification, pas 2 ». *Peut démarrer : P1-01 est fusionnée.* *Fusionnée (lot 3) : ajoute aussi une notification « Import partiel » quand une partie de l'import (runes, sorts ou objets) échoue ; réglage « Notifications ». Ajoute `tauri-plugin-notification` (Cargo.lock +9 paquets relus) : hpl-app non compilable sous Linux, la CI Windows fait foi.*
- [x] **P1-05 Menu clic droit de l'icône** — Ouvrir / Import auto on-off / Quitter. **Fichiers** : `app/src-tauri/src/tray.rs(nouveau)`. **Dép.** : P0-04. S. *Note de fusion : non compilable sous Linux (glib), vérifié par relecture ; la CI Windows fait foi. La case du menu n'est pas resynchronisée si le réglage change depuis l'écran Réglages (mineur).*
- [x] **P1-06 Réglages d'import granulaires** — runes / sorts / objets cochables séparément. **Fichiers** : `crates/shared/src/settings.rs`, `crates/lcu/src/importer/mod.rs`, `app/ui/src/screens/Settings.tsx`. **Dép.** : P0-01. S. **OK si** : test « objets décochés → aucun PUT item-sets ». *Note de fusion : une partie décochée est rapportée « Ok » (pas « ignorée ») dans l'état d'import.*

## Phase 2 — Stockage, rétention, mesures (serveur, 0 appel Riot)

Les choix de schéma faits ici évitent un re-crawl plus tard.

- [x] **P2-01 Rétention d'un an** (D-01 tranchée) — `SUMMARY_KEEP_DAYS` (défaut **365**) et `KEEP_PATCHES` (défaut 2 = comportement actuel) en variables d'env. ; purge quotidienne existante gardée, par lots de 200 (`PRUNE_BATCH`) via l'index `idx_summaries_created`, pour ne jamais bloquer le serveur. Pas de migration de schéma : seules les parties de moins de 30 jours existent encore, elles sont simplement gardées plus longtemps. Taille estimée : 2 à 4 Ko par partie (corps compact, à mesurer sur la base réelle après P2-04) ; pour un cercle d'amis qui consulte ~5 000 parties/mois, ~60 000 parties/an soit **120 à 240 Mo**. Ajouter `VACUUM` incrémental (`PRAGMA auto_vacuum=INCREMENTAL` puis un `VACUUM` unique dans la migration — sans lui le mode ne change pas sur une base existante —, ensuite `incremental_vacuum` après chaque purge). **Fichiers** : `crates/server/src/config.rs`, `crawler/crawler.rs` (`allowed_patches`), `player/service.rs` (`SUMMARY_KEEP_MS` → config), `db/summaries.rs`, `db/migrations.rs`. **Dép.** : P0-02, P2-06. S. **OK si** : tests de config ; test de purge à 365 jours sur dates simulées ; `/v1/meta` affiche la taille de la base et le nombre de parties stockées. *Fusionnée (lot 3).*
- [ ] **P2-06 Relecture des règles Riot sur la durée de stockage** — lire sur developer.riotgames.com (politiques générales, conditions de l'API, pages match-v5) ce qui est dit de la conservation des données de parties ; seule l'annonce Riot de 2019 (historique disponible 2 ans, timeline 1 an) a été trouvée, **aucune règle de durée maximale n'est vérifiée**. Produire une note datée avec liens et citations courtes dans `docs/research/retention-riot.md` ; si une limite < 1 an existe, l'architecte ajuste le défaut de P2-01 avant fusion. Tâche de recherche, aucun code. **Fichiers** : `docs/research/retention-riot.md(nouveau)`. **Dép.** : aucune. S. **OK si** : chaque affirmation a son lien officiel ; ce qui reste introuvable est écrit comme tel.
- [x] **P2-07 Suppression par joueur et purge totale** (issue de P2-06, `docs/research/retention-riot.md`) — Riot relaie les demandes d'effacement RGPD et exige de supprimer le contenu issu de l'API à la fin des conditions d'utilisation : commande serveur `hpl-server forget <riot-id|puuid>` (supprime parties résumées, LP, joueurs suivis liés) et `hpl-server purge-all` (si la clé est révoquée). Rétention 365 jours confirmée compatible (aucune durée maximale trouvée). `forget` est un oubli ponctuel, pas un blocage : le crawler peut redécouvrir le joueur. Les deux commandes refusent de tourner si le serveur est lancé (verrou `<base>.lock`). **Fichiers** : `crates/server/src/main.rs` (sous-commandes), `db/*`. **Dép.** : P0-02. S. **OK si** : tests de suppression complète d'un PUUID, base cohérente après. *Fusionnée (lot 3) : `hpl-server forget <Nom#TAG|puuid>` et `purge-all --yes`, exclusion mutuelle avec le serveur par verrou `flock` sur `<base>.lock` (pris au démarrage, tenu toute la vie du processus, libéré par le noyau à sa mort : un redémarrage après crash ne bloque pas ; créé dans `/data`, propriété de l'utilisateur 10001 du conteneur). `purge-all` vide aussi `patch_champion_stats` et `patch_totals` (test sur toutes les tables du schéma). Arrêter le conteneur avant ces commandes.*
- [x] **P2-02 Agrégats par patch conservés** — table `patch_champion_stats(patch, champion_id, role, tier_rank, games, wins, bans)` remplie quand un patch sort de la fenêtre (juste avant `delete_patches_except`) ; quelques Ko par patch, gardée sans limite. **Fichiers** : `db/patch_stats.rs(nouveau)`, `db/migrations.rs`, `crawler/crawler.rs` (appel avant purge). **Dép.** : P0-02. M. **OK si** : test « patch purgé → agrégat présent, sommes égales aux lignes supprimées ». *Fusionnée (lot 3), migration v5. Taille réelle : ~200-250 Ko par patch (une ligne par champion × rôle × tranche), pas quelques Ko. `patch_totals` (parties par patch et tranche) est le dénominateur des taux de pick/ban, impossible à retrouver une fois les parties purgées. Les bans sont sur des lignes `role = ''` : les consommateurs filtrent `role <> ''` pour les picks.*
- [x] **P2-03 Colonnes de `builds` pour la suite** — `team_id`, `duration_s`, `queue_id`, `platform`, et pour la comparaison au rang `kills, deaths, assists, cs, gold, damage, vision_score, damage_taken`. Anciennes lignes : `team_id` déduit de `win` dans la migration, le reste NULL. **Fichiers** : `crawler/extract.rs`, `types.rs`, `db/crawl.rs`, `db/migrations.rs`. **Dép.** : P0-02. M. Riot 0 (déjà dans match-v5). **OK si** : fixture `match.json` → valeurs attendues ; base migrée lisible ; stats inchangées. *Note de fusion : `team_id` des lignes antérieures à v4 est ARBITRAIRE (déduit de `win`) ; toute requête qui l'utilise comme côté réel doit filtrer `platform IS NOT NULL`.*
- [x] **P2-04 `MatchSummary` élargi** — vision, dégâts subis, soins, objectifs (tours, dragons, nashor), multi-kills, premier sang, page de runes complète ; `#[serde(default)]` pour relire les anciens corps. **Fichiers** : `crates/shared/src/profile.rs`, `crates/server/src/player/parse.rs`. **Dép.** : P0-01. S. **OK si** : ancien corps JSON relu sans erreur ; parse testé sur fixture.
- [x] **P2-05 Débit du crawler mesuré** — `/v1/meta` expose parties stockées sur 24 h, appels/h par usage (crawler, joueurs), joueurs en attente par rang, dernière partie stockée. **Fichiers** : `crawler/crawler.rs` (compteurs), `riot/rate_limiter.rs` (compteur par priorité), `crates/shared/src/stats.rs` (`CrawlerInfo`). **Dép.** : P0-01. S. **OK si** : test des compteurs. Sert à l'accueil (P3-03) et aux seuils de la méta. *Note de fusion : la mesure « 24 h » repose sur `game_creation` (pas de date de stockage : `seen_at` est NULL pour les parties stockées) ; ajouter plus tard un horodatage de stockage (`stored_at`) pour un vrai débit.*

## Phase 3 — Écran d'accueil (utile sans partie en cours)

Premier écran à l'ouverture de l'appli quand on n'est ni en sélection ni en partie (la
sélection garde la priorité dès qu'elle commence, et l'appli revient à l'accueil ensuite).
Tout vient de données **déjà en base** ou déjà servies : agrégations SQL, profil,
historique, LP, Data Dragon. Coût Riot : 0, sauf le profil du joueur (déjà mis en cache).

- [x] **P3-01 Calcul de la tier list (module partagé)** — fonction pure + requête SQL : par champion/rôle/tranche, parties, winrate, pickrate, banrate, rang S…D (winrate ajusté par la borne basse de Wilson + pickrate ; formule documentée dans le code, propre à HPL), avec **écart au patch précédent** (winrate et pickrate). Servie par `GET /v1/tierlist?role=&tier=&max=&patch=`. **Fichiers** : `crates/server/src/tierlist.rs(nouveau)`, `crates/server/src/http/meta.rs(nouveau)`, `crates/shared/src/meta.rs(nouveau)`. **Dép.** : P0-03, P0-06. M. **OK si** : base fixture → ordre attendu ; champions sous `MIN_GAMES` exclus ; écart nul quand le patch précédent manque ; cache 10 min. *Fusionnée (lot 4) : cache 10 min, clé incluant le patch courant ; le chemin « live » (patch courant depuis `builds`) est linéaire en nombre de lignes : à surveiller quand la base grossira.*
- [x] **P3-02 API d'accueil** — `GET /v1/home?tier=&max=` en un seul appel : patch courant, parties analysées, état du crawler (P2-05), top 3 par rôle, 5 champions **en hausse** et 5 **en baisse** (écart de winrate courant vs précédent, minimum de parties sur les deux patchs), 5 plus bannis. **Fichiers** : `crates/server/src/home.rs(nouveau)`, `http/meta.rs` (après P3-01), `shared/src/meta.rs`. **Dép.** : P3-01, P2-05. M. Riot 0. **OK si** : test sur base fixture à deux patchs ; réponse < 200 ms sur la base de démo ; cache 10 min. *Fusionnée (lot 4), coût Riot 0. Mesure architecte en release sur une copie de la base de prod (1 729 parties sur 16.24) avec un faux patch précédent archivé (16.23) : calcul non caché 17-23 ms (cible < 200 ms).*
- [x] **P3-03 Écran Accueil** — cartes : **Moi** (Riot ID, rang solo/flex, LP, mini-courbe de LP, forme sur 10 parties, 3 dernières parties cliquables vers l'historique, **faits marquants** récents (multi-kills, objectifs, premier sang, depuis P2-04) — réutilise `/v1/profile`, `/v1/history`, `/v1/lp`) ; **Méta du patch** (top par rôle de la tranche choisie, en hausse/en baisse, plus bannis, lien vers la tier list) ; **Serveur** (connecté ou non, patch, parties analysées, crawler actif/en pause/limité). États vides explicites : pas de Riot ID → invite à le régler ; serveur injoignable → message et réglages ; base peu remplie → « encore N parties à analyser ». **Fichiers** : `app/ui/src/screens/Home.tsx(+test)`, `app/ui/src/components/home/*`, `app/src-tauri/src/commands/meta.rs(nouveau)`, `crates/lcu/src/meta_client.rs(nouveau)`, `app/ui/src/tabs.ts` (une ligne), `i18n/fr.ts` (clés `home.*`). **Dép.** : P3-02, P0-04, P0-05, P3-07, P3-11. M. **OK si** : tests UI des quatre états (complet, sans Riot ID, serveur injoignable, base vide) ; onglet par défaut hors sélection. *Peut démarrer : P3-01 et P3-02 fusionnées.* *Fusionnée (lot 5). Non fait : le lien vers la tier list (la page tier list relève de P4-01). Le seuil « base peu remplie » `ENOUGH_MATCHES = 1000` est en dur côté UI (`components/home/format.ts`) : à dériver du serveur plus tard.*
- [x] **P3-04 Bascule automatique** — ouverture sur l'Accueil ; passage à la Sélection en `ChampSelect`, retour à l'Accueil après (ou au récap en Phase 7). **Fichiers** : `app/ui/src/App.tsx`. **Dép.** : P3-03, P1-01. S. **OK si** : test UI qui rejoue la suite de phases. *Fusionnée (lot 5). Risque assumé : la bascule automatique vers la Sélection écrase un formulaire Réglages non enregistré.*
- [ ] **P3-05 Ce qui a changé au patch** — écart Data Dragon N vs N-1 (stats de base des champions, objets modifiés), carte résumée sur l'accueil, détail en page champion. Pas de notes de patch rédigées ni copiées. **Fichiers** : `crates/server/src/{ddragon.rs,patch_diff.rs(nouveau)}`, `http/meta.rs`, `components/home/PatchCard.tsx`. **Dép.** : P3-02 (même module HTTP → après). M. Riot 0. **OK si** : fixtures de deux versions → diff attendu.
- [ ] **P3-06 Rotation gratuite** — champion-v3 `champion-rotations`, cache 24 h, carte sur l'accueil. **Fichiers** : `crates/server/src/riot/client.rs`, `http/meta.rs`, `components/home/Rotation.tsx`. **Dép.** : P3-05 (même fichier HTTP). S. Riot 1/jour.

### Structure de l'appli (phase 3, avec l'Accueil)

L'appli passe d'onglets en ligne à une **navigation latérale à sections**, aux noms propres
à HPL (aucun nom, texte, icône ni visuel repris d'un autre outil). Elle s'appuie sur le
registre d'onglets de P0-04 : un écran = un fichier + une ligne dans `tabs.ts` (qui gagne
le champ `section`).

- [x] **P3-07 Navigation latérale à sections** — sections proposées : **Moi** (Accueil, Profil, Historique, Collection), **Méta** (Tier list, Champions, Matchups), **Partie** (Sélection, En cours, Après-partie), **Cercle** (Amis, Classements) ; une section ou un écran pas encore livré n'apparaît pas ; repliable en icônes ; état actif, navigation clavier, libellés traduits. **Fichiers** : `app/ui/src/components/nav/*(nouveau)`, `app/ui/src/tabs.ts`, `app/ui/src/App.tsx`, `i18n/fr.ts` (clés `nav.*`). **Dép.** : P0-04, P0-05, P0-12. M. **OK si** : test UI « registre → menu » (une ligne ajoutée = une entrée), sections vides masquées, flèches haut/bas + Entrée. *Fusionnée (lot 3).*
- [ ] **P3-08 Recherche globale (Ctrl+K)** — palette ouverte par Ctrl+K ou un champ en haut : **joueurs par Riot ID** (`Nom#TAG`, recherches récentes et amis de P5-08 en tête) et **champions** (Data Dragon, insensible aux accents) ; Entrée ouvre le profil ou la page champion ; boutons précédent / suivant (historique de navigation interne) et recharger l'écran courant. Pas d'équipes ni de pros (exclus). **Fichiers** : `app/ui/src/components/search/*(nouveau)`, `app/ui/src/nav-history.ts(nouveau)`, `App.tsx`. **Dép.** : P3-07. M. Riot : 1 appel account-v1 par Riot ID validé (cache existant), 0 pour les champions. **OK si** : tests UI raccourci, tri des résultats, précédent/suivant ; aucune requête par frappe (Riot ID cherché seulement à la validation).
- [ ] **P3-09 Barre de filtres partagée** — composant unique **file** (Toutes, Solo/Duo, Flex, ARAM, Normale, Arena quand P8 est là), **nombre de parties** (20 / 50 / 100 / tout ce qui est stocké) et **saison** (courante, précédentes d'après les parties stockées) ; état commun mémorisé entre Profil, Historique, stats personnelles et Accueil ; passé tel quel aux API (`queue=`, `count=`, `season=`). **Fichiers** : `app/ui/src/components/filters/*(nouveau)`, `app/ui/src/filters.ts(nouveau)`, `crates/shared/src/profile.rs` (type `ProfileFilter`, `#[serde(default)]`). **Dép.** : P3-07, P5-01 (côté serveur). S. **OK si** : test « un filtre changé sur un écran se retrouve sur l'autre » ; valeurs par défaut = comportement actuel. *Débloquée : P5-01 (filtre `queue=` côté serveur) fusionnée.*
- [x] **P3-10 Comptes liés (stockage)** — étend l'existant sans le dupliquer : aujourd'hui `Settings.my_riot_id` (un seul Riot ID) + `resolve_my_riot_id` (`crates/lcu/src/summoner.rs` : client ouvert via `current-summoner` d'abord, réglage ensuite) + commande `get_my_riot_id`. Devient `Settings.accounts: Vec<LinkedAccount>` (Riot ID, puuid, région, icône, niveau, date de dernier usage, origine client/manuel) + `active_account`, `#[serde(default)]`, **migration** de `my_riot_id` vers un premier compte. Liaison automatique : quand le client est ouvert sur un compte inconnu, il est ajouté (icône et niveau depuis `current-summoner`, endpoint du client déjà utilisé) ; repli manuel `Nom#TAG` vérifié par le serveur (`/v1/profile`, cache existant). Tout reste local (réglages de l'appli), y compris client fermé. Pas de connexion Riot (RSO exclu, clé de production). **Fichiers** : `crates/shared/src/settings.rs`, `crates/shared/src/profile.rs` (`LinkedAccount`), `crates/lcu/src/summoner.rs`, `app/src-tauri/src/commands/settings.rs`. **Dép.** : P0-01, P0-04. M. Riot : 1 profil par compte ajouté à la main. **OK si** : test de migration d'anciens réglages (`my_riot_id` seul → 1 compte actif) ; client ouvert sur un compte inconnu → ajouté une fois ; Riot ID invalide refusé ; TS régénéré. *Fusionnée (lot 5) avec P3-03a (client méta `get_home` / `get_tierlist`, commandes de comptes ; hpl-app relu à la main, la CI Windows fait foi). Limite connue : si l'écran Réglages renvoie un ancien `myRiotId` après le retrait du dernier compte, la migration recrée ce compte ; l'UI doit relire les réglages après un retrait (à traiter dans P3-11).*
- [ ] **P3-11 Carte du compte et bascule** — en bas de la navigation latérale (P3-07) : icône de profil, niveau, Riot ID, rang solo (et LP) rafraîchis par le profil serveur existant ; clic → liste des comptes liés (bascule, ajouter `Nom#TAG`, retirer) ; le compte du client ouvert est signalé et choisi par défaut ; tout l'écran courant (Accueil, Profil, Historique, stats, filtres P3-09) se recharge sur le compte actif. **Fichiers** : `app/ui/src/components/nav/AccountCard.tsx(nouveau,+test)`, `app/ui/src/account.ts(nouveau)` (compte actif partagé), `i18n/fr.ts` (clés `account.*`). **Dép.** : P3-07, P3-10. M. **OK si** : tests UI bascule (les écrans reçoivent le nouveau puuid), retrait du compte actif → bascule sur un autre ou état vide. *Peut démarrer : P3-10 et P3-03 fusionnées.*
- [ ] **P3-12 État « aucun compte lié »** — carte et Accueil invitent à ouvrir le client League ou à saisir un Riot ID ; serveur injoignable → compte affiché depuis le cache local, rang marqué « non actualisé ». **Fichiers** : `AccountCard.tsx`, `screens/Home.tsx`. **Dép.** : P3-11, P3-03. S. **OK si** : tests UI des trois états (aucun compte, compte sans serveur, compte complet). *Peut démarrer : P3-10 et P3-03 fusionnées.*

## Phase 4 — Méta et page champion (0 appel Riot, base maison)

Seuils : `MIN_GAMES` (100) par champion/rôle ; 50 pour afficher une paire de matchup,
« peu de données » sous 200. Toujours afficher le nombre de parties.

- [ ] **P4-01 Écran Tier list** — filtres rôle / tranche / patch, tri par colonne, flèches hausse/baisse, clic → page champion. **Fichiers** : `app/ui/src/screens/TierList.tsx(+test)`, `commands/meta.rs`. **Dép.** : P3-01, P3-03 (commandes meta). M.
- [ ] **P4-02 Matchups** — `GET /v1/matchups/{champion}?role=&tier=` : winrate contre chaque adversaire de lane (auto-jointure `builds`), meilleurs / pires. **Fichiers** : `crates/server/src/matchups.rs(nouveau)`, `http/meta.rs`, `shared/src/meta.rs`. **Dép.** : P0-06, P2-03 conseillé. M. **OK si** : fixture 3 parties → winrates exacts ; paires < 50 parties absentes.
- [ ] **P4-03 Synergies** — paires ADC+Support, Jungle+Mid, Jungle+Top. **Fichiers** : `crates/server/src/synergies.rs(nouveau)`, `http/meta.rs`. **Dép.** : P4-02. M.
- [ ] **P4-04 Variantes de build** — top 3 pages de runes, top 3 cœurs d'objets, répartition des rôles, ajoutés à `ChampionStats` avec défaut. **Fichiers** : `crates/server/src/aggregate.rs`, `crates/shared/src/stats.rs`. **Dép.** : P0-01. M. **OK si** : tests d'agrégation ; l'import auto garde la n°1.
- [ ] **P4-05 Évolution par patch** — `GET /v1/champion/{id}/patches?role=` depuis `patch_champion_stats` + patchs courants. **Fichiers** : `http/meta.rs`, `db/patch_stats.rs`. **Dép.** : P2-02, P4-03. S. La courbe se remplit au fil des patchs.
- [ ] **P4-06 Écran Page champion** — WR/PR/BR, parties, runes et variantes, objets et timings, compétences, matchups, synergies, courbe par patch, changements du patch, bouton « Importer ce build » pendant une sélection. **Fichiers** : `app/ui/src/screens/Champion.tsx`, `components/champion/*`. **Dép.** : P4-02…P4-05. L.
- [ ] **P4-07 Fiches Data Dragon** — sorts, passif, stats de base, recettes d'objets, descriptions de runes (`fr_FR`). **Fichiers** : `crates/lcu/src/static_data.rs`, `components/champion/Spells.tsx`. S-M. Riot 0.
- [ ] **P4-08 Comparaison de deux champions** — côte à côte. **Dép.** : P4-06. S.
- [ ] **P4-09 Winrate selon la durée** — tranches de 5 min. **Dép.** : P2-03. S.

## Phase 5 — Profil enrichi (surtout 0 appel)

- [x] **P5-01 Filtres d'historique** — file, champion, résultat ; la file via `queue=` de match-v5 ids (même coût). **Fichiers** : `player/service.rs`, `http/player.rs`, `screens/History.tsx`. **Dép.** : P0-03. S. Riot 1 + parties non stockées. *Fusionnée (lot 4) : `get_history(queue: Option<u32>)` côté Tauri (non compilable sous Linux, relu ; CI Windows fait foi). ARAM Mayhem (2400) non ajouté faute de confirmation de l'identifiant de file.*
- [x] **P5-02 Stats étendues dans le détail de partie** — champs de P2-04. **Fichiers** : `app/ui/src/components/profile/*`. **Dép.** : P2-04. S. *Fusionnée (lot 4).*
- [x] **P5-03 Score de performance et MVP** — note 0-10 pondérée par rôle (formule propre à HPL, documentée) ; meilleur de chaque équipe ; **détail par axes sur 100** (ex. combat, survie, vision, objectifs, farm, régularité ; axes et pondérations propres à HPL), par partie et en moyenne sur la sélection de la barre de filtres. **Fichiers** : `crates/server/src/player/score.rs(nouveau)`, `shared/src/profile.rs`. **Dép.** : P2-04. M. **OK si** : tests sur fixtures. *Limite assumée : le score n'est pas encore branché (`HistoryPage`, route, UI) ; `score_match` et `average` sont prêts, à brancher avec P5-02/P7.* *Fusionnée (lot 4) : score calculé et testé mais pas encore branché dans l'interface (limite assumée, à brancher avec P5-04 / P3-03).*
- [ ] **P5-04 Statistiques personnelles** — **performance par champion** (parties, V-D, winrate, KDA moyen, CS/min), **winrate par rôle avec nombre de parties**, par file (filtres de P3-09), moyennes, séries en cours, records, sur les parties stockées. **Fichiers** : `player/aggregates.rs(nouveau)`, `http/player.rs`, `screens/Profile.tsx`. **Dép.** : P2-01, P2-04. M. Riot 0.
- [ ] **P5-05 Remplissage d'historique en arrière-plan** — joueurs suivis (`tracked_players`) : 20-50 dernières parties en priorité `Background`, budget ≤ 10 appels/2 min. **Fichiers** : `player/backfill.rs(nouveau)`, `main.rs`. **Dép.** : P2-01. M. **OK si** : test du budget avec faux client ; cède dès qu'une requête joueur attend.
- [ ] **P5-06 Maîtrise des champions** — champion-mastery-v4 by-puuid, cache 1 h. **Fichiers** : `riot/client.rs`, `player/service.rs`, `shared/src/profile.rs`, `screens/Profile.tsx`. **Dép.** : P0-03. S. Riot 1.
- [ ] **P5-07 Actualiser + fraîcheur** — ignore le cache serveur (1 fois/min/joueur au plus), « mis à jour il y a 3 min ». **Fichiers** : `player/service.rs`, `http/player.rs`, `screens/Profile.tsx`. S. Riot 14 au pire.
- [ ] **P5-08 Amis suivis et recherches récentes** (décision : amis seulement) — liste locale dans les réglages de l'appli, rang et dernière partie en un coup d'œil, aussi en carte sur l'accueil. **Fichiers** : `shared/src/settings.rs`, `app/src-tauri/src/settings.rs`, `components/home/Friends.tsx`. S. Riot 0 (+ profil à l'ouverture).
- [ ] **P5-09 LP gagnés/perdus par partie** — rapprochement `lp_snapshots` ↔ fin de partie ; pour soi, voir P7-02. **Fichiers** : `player/lp_match.rs(nouveau)`. **Dép.** : P5-04. M.
- [ ] **P5-10 Comparaison de deux joueurs + parties ensemble.** **Dép.** : P5-04. M. Riot 2 profils.
- [ ] **P5-11 Timeline à la demande** — or/XP, écart à 10/15 min, ordre réel des achats et compétences. **Fichiers** : `player/timeline.rs(nouveau)`, `shared/src/profile.rs`, `components/profile/Timeline.tsx`. **Dép.** : P2-01. L. Riot +1 par partie ouverte.
- [ ] **P5-12 Défis** — lol-challenges-v1 player-data (**à vérifier** sur clé perso). M. Riot 1.
- [ ] **P5-13 Bilan par patch / saison** — sur un an de parties stockées (rang de fin de saison = dernier relevé `lp_snapshots`). **Dép.** : P2-01, P5-04. M. Riot 0.
- [ ] **P5-14 Bascule « par rapport à ta moyenne »** — sur l'en-tête du profil et le détail de partie, chaque chiffre peut s'afficher en écart à la moyenne du joueur sur la sélection courante (filtres P3-09) ; nom de la bascule propre à HPL. Distinct de P7-03 (moyenne du rang). **Fichiers** : `player/aggregates.rs`, `screens/Profile.tsx`, `components/profile/*`. **Dép.** : P5-04, P3-09. S. Riot 0. **OK si** : test calcul d'écart ; bascule mémorisée.
- [ ] **P5-15 Collection** — skins possédés / total (et champions possédés) pour **soi seulement**, via le LCU local (`/lol-inventory/v2/inventory/CHAMPION_SKIN` ou `/lol-champions/v1/inventories/{summonerId}/skins-minimal`, **à vérifier** sur le client : endpoint exposé par le client, non documenté publiquement par Riot) ; total depuis Data Dragon (`championFull.json`, skins par champion). Rien n'est envoyé au serveur. **Fichiers** : `crates/lcu/src/collection.rs(nouveau)`, `app/src-tauri/src/commands/player.rs`, `app/ui/src/screens/Collection.tsx(nouveau)`, `tabs.ts` (une ligne). **Dép.** : P0-04, P3-07. S. Riot 0. **OK si** : faux LCU → compte exact ; client fermé → état vide explicite ; champ absent sans panique.
- [ ] **P5-16 Vue multi-comptes** — sur le Profil, cumul ou comparaison des comptes liés (P3-10) : rang de chacun, parties et winrate agrégés sur la sélection P3-09 ; aucune donnée envoyée au serveur au-delà des profils déjà demandés. **Dép.** : P3-10, P5-04. S. Riot 0 (parties stockées).

## Phase 6 — Partie en cours, dans l'appli (pas d'overlay)

Chargement progressif ; cache serveur par PUUID (rang 10 min, maîtrise 1 h) ; 404
spectator en cache négatif 60 s ; priorité `Interactive`.

- [ ] **P6-01 API partie en cours** — `GET /v1/live/{puuid}` : spectator-v5 active-games (**à vérifier**) → 10 joueurs, champions, sorts, bans, file, durée. **Fichiers** : `crates/server/src/live/mod.rs(nouveau)`, `http/live.rs(nouveau)`, `shared/src/live.rs(nouveau)`, `riot/client.rs`. **Dép.** : P0-03. S. Riot 1.
- [ ] **P6-02 Rang et maîtrise des 10 joueurs** — rangs d'abord, puis maîtrise du champion joué (0 point = « première partie dessus »). **Fichiers** : `live/players.rs`, `http/live.rs`. **Dép.** : P6-01, P5-06. M. Riot 10 + 10.
- [ ] **P6-03 Écran Partie en cours** — s'ouvre sur `InProgress`, deux équipes, rang, winrate de saison, maîtrise, séries (à la demande), matchup de lane. **Fichiers** : `screens/Live.tsx`, `commands/live.rs`, `crates/lcu/src/live_client.rs(nouveau)`. **Dép.** : P6-02, P1-01, P4-02. M.
- [ ] **P6-04 Sélection enrichie** — seulement ce que le client montre déjà (alliés non masqués, adversaire révélé) : matchup, contres suggérés, suggestions de bans. **Jamais** de dé-anonymisation en classée ; HPL propose, le joueur clique. **Fichiers** : `screens/Selection.tsx`, `components/selection/*`. **Dép.** : P3-01, P4-02. L. Riot 0.
- [ ] **P6-05 Rôle probable des adversaires** — heuristique sorts/champion/répartition des rôles. **Dép.** : P4-04. M.
- [ ] **P6-06 Partie en cours d'un ami** — bouton « En partie ? » sur le profil d'un ami. S. Riot 1.

## Phase 7 — Après la partie

- [ ] **P7-01 Récap de fin de partie** — sur `EndOfGame` : LCU `/lol-end-of-game/v1/eog-stats-block` (**à vérifier**, 0 appel) puis match-v5 (score P5-03). **Fichiers** : `crates/lcu/src/end_of_game.rs(nouveau)`, `screens/Recap.tsx`. **Dép.** : P1-01, P5-03. M. Riot 1.
- [ ] **P7-02 LP de la partie pour soi** — `/lol-ranked/v1/current-ranked-stats` avant/après. **Fichiers** : `crates/lcu/src/ranked.rs`, `end_of_game.rs`. **Dép.** : P7-01. S. Riot 0.
- [ ] **P7-03 Comparaison à la moyenne du rang** — moyennes par (champion, rôle, tranche) depuis les colonnes P2-03. **Fichiers** : `crates/server/src/averages.rs(nouveau)`, `http/meta.rs`. **Dép.** : P2-03 + quelques semaines de données. L.
- [ ] **P7-04 Notes personnelles sur un joueur** — locales, rappelées quand on le recroise. **Fichiers** : `app/src-tauri/src/notes.rs(nouveau)`, `shared/src/settings.rs`. M.

## Phase 8 — Autres modes (ARAM, Arena, Flex)

Pas de ladder ARAM/Arena : on part des joueurs connus. Chaque file prend du quota au solo/duo (D-07).

- [ ] **P8-01 Crawler multi-files** — `CRAWL_QUEUES=420,450,1700`, part de quota par file, `queue_id` stocké. **Fichiers** : `crawler/crawler.rs`, `config.rs`. **Dép.** : P2-03, P2-05. M.
- [ ] **P8-02 Builds ARAM + import.** **Dép.** : P8-01, P1-03. M.
- [ ] **P8-03 Arena** — augments, placement 1-8 ; schéma dédié. **Dép.** : P8-01. L. Seulement si le mode est ouvert.
- [ ] **P8-04 Flex (440).** S après P8-01.

## Phase 9 — Classements et suivis d'amis

- [ ] **P9-01 Classement Challenger / GM / Maître** — league-v4, 1 fois/h, servi depuis la base. **Fichiers** : `crates/server/src/ladder.rs(nouveau)`, `http/ladder.rs`, `screens/Ladder.tsx`. **Dép.** : P0-03. S. Riot 3/h.
- [ ] **P9-02 Alertes sur les amis suivis** — « en partie » (spectator toutes les 2 min) et « rang changé » (league toutes les 15 min) ; budget ≤ 10 appels/2 min, 20 amis max. **Dép.** : P6-01, P1-04, P5-08. M.
- [ ] **P9-03 Parties vedettes** — spectator-v5 `featured-games` (**à vérifier**). S.
- [ ] **P9-04 Meilleurs joueurs d'un champion** — depuis la base. L. Riot 0.
- [ ] **P9-05 « Déjà croisé »** — index puuid → parties stockées. M. Riot 0.

## Phase 10 — Finition et distribution

- [ ] **P10-01 Anglais** — `i18n/en.ts`, langue du client (`/riotclient/region-locale`) ou choisie ; Data Dragon dans la locale. **Dép.** : P0-05. M.
- [ ] **P10-02 Thème clair** — variables CSS ; défaites jamais en rouge. S.
- [ ] **P10-03 Export en image** — build, profil, récap → PNG. M.
- [ ] **P10-04 Diagnostic** — « Copier les infos de diagnostic » (sans secret). S.
- [ ] **P10-05 « Quoi de neuf »** après mise à jour (marqueur `take_show_marker` existant). S.
- [ ] **P10-06 Signature de code Windows** — dépend de D-08. M.
- [ ] **P10-07 Multi-région** — dépend de D-06. Colonne `platform` (P2-03), un crawler par plateforme sur le même limiteur, choix dans l'appli. L.

---

## Exclus et pourquoi

| Fonction | Raison |
|---|---|
| Overlay en jeu (build, minuteurs, infos des joueurs par-dessus le jeu) | Règle du projet. |
| **Overlays de toute sorte** (y compris bandeaux d'avertissement liés à un overlay) | Règle du propriétaire et conformité : HPL n'affiche rien par-dessus le jeu. |
| **Enregistrements, clips et montages vidéo** | Règle du propriétaire (pas de capture du jeu) ; lourd et hors du but d'HPL. |
| **Regarder des streamers / parties de streamers** | Règle du propriétaire (amis seulement) ; dépend d'API tierces non Riot. |
| **Tout ce qui est premium, abonnement, publicité ou fonction payante** | Règle du propriétaire (outil gratuit pour un cercle d'amis) ; un usage commercial des données exigerait en plus une autre clé et l'accord de Riot. |
| Minuteurs de sorts / d'objectifs adverses, suivi en direct | Avantage en partie ; exigerait l'état de jeu en direct. Politique Riot + règle anti-overlay. |
| Lecture mémoire, injection, Live Client Data pour aider en jeu | Interdit. |
| **Acceptation automatique de la partie** | Décision du propriétaire : notification seule (P1-04). |
| Pick / ban / échange automatiques | Automatisation de jeu : HPL propose, le joueur clique. |
| Dé-anonymiser les joueurs en sélection classée | Contourne une protection voulue par Riot. |
| **Suivi de pros et de streamers, API Twitch** | Décision du propriétaire : seulement les amis (comptes suivis locaux). |
| **macOS, Linux** | Décision du propriétaire : Windows seul (Linux : client League non supporté). |
| Esports (calendrier, résultats) via l'API lolesports | Non officielle. |
| **Connexion avec le compte Riot (RSO)** | Exige une clé de production ; le compte se lie par le client local ou un Riot ID saisi (P3-10). |
| Tournois (tournament-v5) | Clé de production requise. |
| Lancer le spectateur du client | Pas d'API publique. |
| Notes de patch rédigées, textes, visuels ou données d'un autre site | Seul l'écart Data Dragon calculé par HPL (P3-05). |
| Serveur public / revente des données | Politique Riot (« data broker ») : serveur réservé au cercle d'amis, clé d'accès obligatoire. |
| Séries de promotion | Plus exposées de façon fiable par l'API. |

## Décisions

### Tranchées par le propriétaire (18/12)

- **D-02 Pros / streamers** : non, seulement les amis (P5-08, P9-02).
- **D-03 Partie trouvée** : notification seule, pas d'acceptation auto (P1-04).
- **D-04 Plateformes** : Windows seul.
- **D-01 Rétention des parties de l'historique** : **1 an** (assez pour des stats par saison) — P2-01, sous réserve de la relecture des règles Riot (P2-06).

### Encore ouvertes

| # | Question | Recommandation de l'architecte |
|---|---|---|
| D-05 | **Anciens patchs** (2 gardés aujourd'hui) | 2 patchs complets + agrégats compacts à vie (P2-02). |
| D-06 | **Multi-région** (Corée validée en principe) | Plus tard (P10-07) : même clé = même quota. À revoir après la mesure du débit (P2-05). |
| D-07 | **Part du quota pour ARAM/Arena** | Solo/duo d'abord ; ARAM à 20 % quand le solo/duo dépasse ~5 000 parties par patch en Émeraude+. |
| D-08 | **Signature de code Windows** (certificat payant) | Non pour un cercle d'amis ; accepter l'avertissement SmartScreen. |
| D-09 | **Clé de production Riot** | Pas maintenant (exige un produit public). |
| D-10 | **Hébergement** | **Fait le 18/12** : le serveur tourne dans un conteneur Hyperlite `hpl` (Debian 12, 3 Go), joignable par Tailscale, avec mise à jour automatique depuis `main` (minuteur toutes les 5 min : build puis remplacement, retour arrière si `/health` échoue). L'ancien serveur Windows est à arrêter. |

## Ordre conseillé

P0 (P0-01 et P0-02 d'abord, P0-12 après P0-04) → P1 et P2 en parallèle → **P3 Accueil + structure de l'appli (P3-07 → P3-08, P3-09 ; P3-10 → P3-11 → P3-12)** → P4 et P5 en
parallèle → P6 → P7 → P8/P9 → P10. Lots et propriété des fichiers : [`AGENTS.md`](AGENTS.md).
