# Publier une mise à jour de HPL

HPL se met à jour tout seul : les joueurs installent l'appli une fois depuis la
Release GitHub, puis l'appli propose les nouvelles versions (vérification au
démarrage et toutes les 6 heures, bouton « Installer et redémarrer »).

## La clé de signature et l'approbation

La clé privée `TAURI_SIGNING_PRIVATE_KEY` signe chaque mise à jour. Sa place est
dans l'environnement GitHub `release` (Settings → Environments), limité à `main`
et soumis à une approbation, et non dans les secrets du dépôt. Seul le job
`publish` y a accès, une fois l'installateur compilé. La clé publique
correspondante est dans `app/src-tauri/tauri.conf.json`
(`plugins.updater.pubkey`). Ne jamais commiter la clé privée, ni changer cette
paire de clés : les applis installées refuseraient toutes les mises à jour.

`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` est optionnel : la clé actuelle n'a pas de
mot de passe.

Sans la clé, ou si la signature n'est pas celle que les applis attendent, le job
s'arrête avant de publier.

### Créer l'environnement (une seule fois)

```sh
gh api -X PUT repos/twikles/hpl/environments/release --input - <<'JSON'
{
  "prevent_self_review": false,
  "reviewers": [{ "type": "User", "id": 169647337 }],
  "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
}
JSON
gh api -X POST repos/twikles/hpl/environments/release/deployment-branch-policies -f name=main -f type=branch
```

Puis déplacer la clé, depuis le fichier d'origine (GitHub ne sait pas relire un
secret déjà enregistré) :

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY --env release --repo twikles/hpl < chemin/de/la/cle
```

Publier une version, vérifier que les applis la reçoivent, et seulement ensuite
retirer l'ancien emplacement :

```sh
gh secret delete TAURI_SIGNING_PRIVATE_KEY --repo twikles/hpl
```

Tant que l'environnement n'a pas de réviseur, la publication passe sans attendre.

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
   l'installateur NSIS, sans le signer.
4. GitHub demande l'approbation (e-mail, ou page du run : **Review
   deployments** → `release` → **Approve and deploy**). Vérifier d'abord que le
   run vient bien du commit attendu sur `main`.
5. Le job `publish` signe l'installateur, contrôle la signature, puis crée la
   Release `vX.Y.Z` avec l'installateur `.exe` et sa signature `.exe.sig`, et
   ajoute `latest.json` en dernier.
6. Les applis installées lisent
   `https://github.com/twikles/hpl/releases/latest/download/latest.json`
   et proposent la mise à jour si la version est plus récente.

Tant que l'approbation n'est pas donnée ou refusée, le run reste en attente : les
pushs suivants sur `main` attendent leur tour, et le serveur, qui ne se met à
jour que sur une CI verte, garde sa version. Sans réponse sous 30 jours, GitHub
abandonne le run.

Ne pas créer de Release ni de tag à la main sur github.com : un push de tag
`v*` construit seulement un installateur non signé (artefact du run), sans rien
publier.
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
