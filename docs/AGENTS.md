# Protocole des agents HPL

Pour les agents d'exécution (Sonnet, effort moyen) qui codent les tâches de
[`ROADMAP.md`](ROADMAP.md), et pour l'architecte (Opus) qui distribue, relit et fusionne.
Tout est en français : code commenté en anglais comme l'existant, mais textes UI,
messages d'erreur visibles, comptes-rendus et docs en français.

## 1. Prendre une tâche

1. L'architecte assigne **une tâche** (`Pn-mm`) par agent, avec la liste de fichiers dont
   l'agent a la propriété. L'agent ne choisit pas lui-même dans la roadmap.
2. Vérifier que les dépendances (`Dép.`) sont cochées dans `ROADMAP.md`. Sinon : s'arrêter
   et le signaler.
3. Partir de `main` à jour, dans un worktree isolé, branche `task/Pn-mm-sujet-court`.
4. Si la tâche contient un point **(à vérifier)** : lire la page officielle
   (developer.riotgames.com) ou capturer un vrai payload LCU **avant** de coder, et citer
   la source dans le compte-rendu. Introuvable = le dire, ne pas inventer de forme d'API.
5. TDD : test qui échoue → implémentation → test qui passe.
6. Ne cocher **ni** `ROADMAP.md` **ni** `BACKLOG.md` : l'architecte le fait à la fusion.

## 2. Propriété des fichiers (zéro conflit)

Règle : **une tâche = un ensemble de fichiers**. Un agent ne modifie que les fichiers
listés dans sa tâche (+ les fichiers de test qui leur sont propres et les nouveaux
fichiers qu'il crée dans ces dossiers). Besoin d'en toucher un autre → s'arrêter et
demander à l'architecte, qui réassigne ou séquence.

### Fichiers « chauds » (un seul agent à la fois, toujours)

| Fichier | Pourquoi |
|---|---|
| `crates/shared/src/lib.rs` (jusqu'à P0-01) puis chaque `crates/shared/src/<domaine>.rs` | Types partagés, régénèrent `app/ui/src/generated/` |
| `app/ui/src/generated/**` | **Jamais édité à la main** ; régénéré par `cargo test -p hpl-shared` et commité par l'agent propriétaire du type |
| `crates/server/src/db/migrations.rs` | Numéros de version : un seul ajout à la fois |
| `crates/server/src/http/mod.rs`, `crates/server/src/lib.rs`, `crates/server/src/main.rs` | Assemblage |
| `crates/server/src/riot/client.rs` | Trait `RiotApi`/`PlayerApi` partagé crawler/joueurs |
| `crates/lcu/src/connection.rs`, `crates/lcu/src/orchestrator.rs` | Cœur LCU |
| `app/src-tauri/src/main.rs`, `Cargo.toml` (tous), `package.json`, `Cargo.lock`, `package-lock.json` | Dépendances et assemblage |
| `app/ui/src/App.tsx`, `app/ui/src/tabs.ts`, `app/ui/src/i18n/fr.ts` | Navigation, textes |

**Ajouts d'une ligne aux fichiers d'assemblage** (`tabs.ts`, `http/mod.rs`, enregistrement
d'une commande Tauri, une clé i18n) : autorisés pour une tâche **seulement si sa fiche les
liste** ; l'architecte fusionne ces tâches l'une après l'autre (rebase trivial). Pour
`i18n/fr.ts`, chaque tâche ajoute ses clés dans **un bloc préfixé** (`home.*`, `tierlist.*`…)
en fin de fichier, jamais au milieu.

**Nouvelle dépendance** (crate ou paquet npm) : à demander à l'architecte, qui l'ajoute
lui-même avant de lancer le lot.

### Lots (après la phase 0)

`∥` = parallélisable entre agents ; `→` = séquentiel.

| Lot | Tâches | Mode | Remarque |
|---|---|---|---|
| L0-a | P0-01 ∥ P0-02 ∥ P0-07 ∥ P0-08 ∥ P0-09 | parallèle | Fichiers disjoints (shared / db / runes / connection / tests orchestrateur) |
| L0-b | P0-03 → P0-06 | séquentiel | Après P0-02 ; P0-06 touche `db/crawl.rs` |
| L0-c | P0-04 → P0-05 → P0-10 | séquentiel | Après P0-01 ; UI et coque |
| L1 | P1-01 → (P1-02 ∥ P1-03 ∥ P1-04 ∥ P1-05) ; P1-06 ∥ tout | mixte | P1-01 seul touche `connection.rs` et `lcu_state.rs` ; P1-04 et P1-06 touchent `settings.rs` (shared) → **P1-04 → P1-06** |
| L2 | P2-06 ∥ P2-03 ∥ P2-04 ∥ P2-05, puis P2-01, puis P2-02 | mixte | P2-01/P2-02/P2-03 ajoutent chacun une migration → fusion dans l'ordre P2-03, P2-01, P2-02 ; P2-06 est de la recherche seule |
| L1 ∥ L2 | tout L1 en parallèle de tout L2 | parallèle | Client LCU vs serveur : aucun fichier commun sauf `shared` (domaines différents : `lcu_state.rs`/`settings.rs` vs `profile.rs`/`stats.rs`) |
| L3 | P3-01 → P3-02 → P3-03 → P3-04 ; P3-05 → P3-06 après P3-02 | séquentiel serveur, UI après | `http/meta.rs` et `shared/meta.rs` partagés ; P3-03 (UI) peut démarrer sur une fixture dès que le type de P3-02 est fusionné |
| L4 ∥ L5 | Serveur méta (P4-02 → P4-03 → P4-05) ∥ P4-04 ∥ P4-07 ∥ Profil serveur (P5-01, P5-03, P5-04, P5-05, P5-06, P5-07 : séquentiels entre eux car `player/service.rs` + `http/player.rs`) | mixte | Écrans UI (P4-01, P4-06, P5-02, P5-08) en parallèle entre eux, chacun dans son `screens/X.tsx` + `components/x/*` |
| L6+ | Selon dépendances de la roadmap | à planifier par l'architecte au début de chaque phase | |

**Premier lot recommandé : L0-a** (5 agents).

## 3. Règles de code (non négociables)

- Pas d'`unwrap`/`expect`/`panic!` hors tests et démarrage (`main`) ; erreurs `thiserror`.
- Clé Riot (`RIOT_API_KEY`), `ACCESS_KEYS`, clé de signature : **jamais** dans le code, les
  logs, les tests, les fixtures, les messages d'erreur, les comptes-rendus. Ne pas ouvrir
  `crates/server/.env`.
- **Quota Riot** : tout appel passe par `RiotClient` et donc le limiteur. Les requêtes
  déclenchées par un joueur sont `Priority::Interactive`, tout le reste `Background`.
  Indiquer dans la PR le coût à froid et la mise en cache (TTL, cache négatif). Aucune
  boucle sur N joueurs sans plafond explicite. Une tâche de fond a un budget écrit en
  constante et testé.
- **Conformité** : API Riot officielle (developer.riotgames.com) et endpoints LCU via
  lockfile/WebSocket seulement. Pas d'overlay avant la phase 11 (dernière, dans les limites
  Riot), jamais de lecture mémoire, pas de clic
  automatique en jeu ni en sélection, pas de dé-anonymisation, pas de scraping. Aucun
  nom, texte, visuel ou donnée d'un site concurrent (pas même dans les commentaires,
  fixtures ou noms de variables).
- UI : textes via `t()` (après P0-05), palette Lavande, nombres au format français
  (espaces insécables). Défaites **en rouge** : choix de l'utilisateur (décembre 2026), qui
  remplace l'ancienne règle inverse ; le résultat reste aussi dit en toutes lettres, jamais par
  la couleur seule.
- Base : toute modification de schéma = une migration numérotée + test de migration
  depuis l'état précédent ; une purge se fait par lots.
- Pages de runes créées : préfixe `HPL · `.
- Pas de tests longs ni de boucles sans fin ; tests temporels avec `tokio::time::pause`.

## 4. Gates (tous verts avant de rendre la main)

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
git diff --exit-code app/ui/src/generated   # après les tests : types TS commités
cd app/ui && npm test && npm run build
```

Un agent sur Linux ne peut pas compiler la coque Windows : il le signale, la CI Windows
(`ci.yml`, job windows) fait foi avant fusion.

## 5. Compte-rendu de l'agent (format imposé, ≤ 40 lignes)

```
Tâche : Pn-mm — titre
Branche : task/Pn-mm-...   Commit(s) : <sha>
Fichiers modifiés : liste (signaler tout fichier hors de la fiche et pourquoi)
Ce qui est fait : 3-6 puces
Critères d'acceptation : un par ligne, OK/KO + test qui le prouve (nom du test)
Gates : fmt OK · clippy OK · test OK (N tests) · TS générés OK · npm test OK · build OK
Coût Riot : appels à froid, cache, priorité (ou « 0 »)
Sources vérifiées : liens officiels / payload capturé (ou « aucune nécessaire »)
Points ouverts / risques : ...
```

## 5 bis. Relecture croisée entre agents (obligatoire)

Chaque branche `task/Pn-mm-*` est relue par **un autre agent Sonnet** (jamais son auteur),
dont le rôle est de la contester : chercher le bug, le test qui ne prouve rien, le fichier
touché hors de la liste, un secret, un `unwrap`, un dépassement de quota, un écart avec les
critères « OK si ». Il relance lui-même les gates et rend : verdict (OK / à corriger), liste
numérotée des défauts avec fichier:ligne. L'auteur corrige, puis l'architecte (Opus) tranche
et fusionne. Aucune fusion sans la relecture croisée **et** la relecture de l'architecte.

## 6. Checklist de relecture (architecte)

Pour chaque branche, avant fusion dans `main` :

1. **Périmètre** — seulement les fichiers de la fiche ; pas de refactor non demandé ; pas
   de dépendance ajoutée en douce.
2. **Secrets** — `git diff main... | grep -iE 'RGAPI|api[_-]?key|x-hpl-key|password|token'`
   ne montre rien de sensible ; aucun log de requête complète ou d'en-tête.
3. **Robustesse** — `grep -n 'unwrap()\|expect(\|panic!' ` hors `#[cfg(test)]` et `main` ;
   `as` numériques douteux ; indices de tableau non vérifiés ; JSON Riot/LCU lu avec
   défauts tolérants (champ absent ≠ panique).
4. **Quota Riot** — priorité correcte, coût à froid conforme à la fiche, cache présent,
   429/404 gérés (cache négatif), pas de `join_all` non borné sur des appels Riot hors
   limiteur, budget de fond testé.
5. **Conformité** — endpoints officiels seulement, aucune automatisation de jeu, rien qui
   ressemble à un concurrent ; points « à vérifier » sourcés.
6. **Async / SQLite** — pas d'accès `Repo` bloquant dans un handler async (après P0-03) ;
   transaction pour les écritures multiples ; migration testée depuis la version
   précédente ; index utilisé par les nouvelles requêtes.
7. **Tests** — chaque critère d'acceptation a son test ; le test échoue sans le
   changement ; pas de `sleep` réel long ; fixtures sans données personnelles réelles
   (Riot IDs inventés).
8. **Types partagés** — `ts-rs` régénéré et commité ; champs nouveaux avec `#[serde(default)]`
   quand des données anciennes existent ; compat appli ancienne ↔ serveur nouveau
   (l'appli installée n'est pas mise à jour en même temps que le serveur).
9. **UI** — textes traduits, états vide / chargement / erreur, accessibilité de base
   (libellés, contraste), défaites en rouge et dites en toutes lettres.
10. **Gates** relancés par l'architecte sur la branche rebasée, puis fusion, puis case
    cochée dans `ROADMAP.md` (et `BACKLOG.md` si l'élément y figure).

Refus → retour à l'agent avec la liste numérotée des points à corriger ; la correction
est revérifiée sur les mêmes points.
