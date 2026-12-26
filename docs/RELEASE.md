# Publier une mise à jour de HPL

HPL se met à jour tout seul : les joueurs installent l'appli une fois depuis la
Release GitHub, puis l'appli propose les nouvelles versions (vérification au
démarrage et toutes les 6 heures, bouton « Installer et redémarrer »).

## Une seule fois : ajouter le secret de signature

Dans GitHub : Settings → Secrets and variables → Actions → New repository secret.

- `TAURI_SIGNING_PRIVATE_KEY` : le contenu de la clé privée de signature.

La clé n'a pas de mot de passe : il n'y a pas de second secret à créer
(`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` est optionnel et laissé vide). La clé
publique correspondante est déjà dans `app/src-tauri/tauri.conf.json`
(`plugins.updater.pubkey`). Ne jamais commiter la clé privée.

Sans ce secret, la CI reste verte mais ne produit ni signature ni
`latest.json` : aucune mise à jour ne peut alors être proposée.

## À chaque mise à jour

Pour publier, monter la version dans `app/src-tauri/tauri.conf.json` (et
`Cargo.toml`) sur main ; la CI publie la Release. C'est le seul chemin de
publication.

1. Dans un commit sur main, passer `version` de `app/src-tauri/tauri.conf.json`
   (et `version` de `[workspace.package]` dans `Cargo.toml`) à une version
   strictement plus élevée que la précédente (ex. `0.3.0` après `0.2.0`).
2. La CI vérifie d'abord les tests (job `linux`). S'ils échouent, rien n'est
   publié.
3. Le job `version-check` voit que la Release `vX.Y.Z` n'existe pas encore
   (ou qu'elle n'a pas de `latest.json`). Le job Windows construit alors
   l'installateur NSIS et le signe. Il crée la Release `vX.Y.Z` avec
   l'installateur `.exe` et sa signature `.exe.sig`, puis ajoute `latest.json`
   en dernier.
4. Les applis installées lisent
   `https://github.com/twikles/hpl/releases/latest/download/latest.json`
   et proposent la mise à jour si la version est plus récente.

Ne pas créer de Release ni de tag à la main sur github.com : un push de tag
`v*` construit seulement l'installateur (artefact du run), sans rien publier.
Deux publications de la même version ne peuvent pas se chevaucher (groupe de
`concurrency` par version), et un run sur main n'est jamais annulé en cours de
publication.

La Release créée par la CI est publiée directement (ni brouillon ni
« pre-release ») : l'adresse `latest` la désigne dès que `latest.json` est en
ligne.

## Avant chaque nouvelle saison

1. Dès que Riot a annoncé la date, compléter `SEASON_START` dans le `.env` du
   serveur, par exemple `SEASON_START=2026-01-08,AAAA-MM-JJ`, puis redémarrer le
   serveur. La nouvelle saison commence toute seule ce jour-là (minuit UTC).
2. Une fois la saison commencée, ne laisser que la nouvelle date, et la mettre
   comme valeur par défaut (`DEFAULT_SEASON_START`, `crates/server/src/config.rs`).
3. Rien à faire pour le rang « Auto » : l'appli garde le palier d'avant la remise
   à zéro (`crates/lcu/src/own_tier.rs`).
