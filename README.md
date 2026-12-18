# HPL

HPL est un compagnon pour League of Legends, en deux morceaux :

- **Un serveur maison** (Rust, axum, SQLite, livré en image Docker). Il explore les parties classées solo/duo de tous les rangs sur EUW avec l'API Riot et publie, par champion, par rôle et par tranche de rang, les meilleures runes, sorts d'invocateur, objets et ordre des compétences.
- **Une application Windows** (Tauri + React). Elle détecte la sélection des champions dans le client League et y importe automatiquement runes, sorts et set d'objets, en interrogeant ton serveur.

La clé de l'API Riot ne vit que sur le serveur (variable `RIOT_API_KEY`) ; l'application ne la connaît jamais.

## Par où commencer

- Installer le serveur : [`crates/server/README.md`](crates/server/README.md)
- Installer et tester l'application Windows : [`app/README.md`](app/README.md)

## Organisation

- `crates/shared` : contrat de données (types serde, export TypeScript via ts-rs)
- `crates/server` : crawler, agrégation et API HTTP (`hpl-server`)
- `crates/lcu` : cœur de l'app — connexion au client League (LCU), import, client de stats, orchestrateur
- `app/src-tauri` : coque Tauri (`hpl-app`) : fenêtre, zone de notification, lancement au démarrage, réglages
- `app/ui` : interface React + TypeScript (types générés dans `app/ui/src/generated`)

## Intégration continue

`.github/workflows/ci.yml` : sous Linux, formatage, clippy, tests Rust, vérification que les types TypeScript générés sont commités, tests et build de l'UI, image Docker du serveur ; sous Windows (branche `main`, tags `v*`, branche `hpl-phase1` ou lancement manuel), clippy de `hpl-lcu` et `hpl-app` puis build de l'installateur NSIS publié comme artefact `HPL-windows-installer`.
