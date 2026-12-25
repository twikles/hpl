# Travailler sur HPL

## Les deux branches

| Branche | Rôle |
|---|---|
| `main` | Production. Le serveur se déploie tout seul quand la CI est verte, et une nouvelle version publie l'appli. |
| `dev` | Intégration. Tout le travail y arrive en premier. |

Aucune des deux ne se supprime ni ne s'écrase ; `main` n'accepte que des demandes de fusion.

## Faire un changement

1. Partir de `dev` : `git switch dev && git pull && git switch -c feat/mon-sujet`
2. Ouvrir une demande de fusion vers `dev`.
3. Pour mettre en production : une demande de fusion de `dev` vers `main`. Les contrôles
   `linux`, `ui` et `docker` doivent être verts.

Pour publier une version, monter `version` dans `Cargo.toml` et `app/src-tauri/tauri.conf.json`
dans la demande vers `main`, puis ne rien pousser sur `main` avant que la Release soit en ligne.

## Avant de proposer

```bash
cargo fmt --all --check && cargo clippy --all-targets -- -D warnings && cargo test
cd app/ui && npm test && npm run build
```

Ne jamais commiter de secret (`.env`, clés).
