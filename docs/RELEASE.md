# Publier une mise à jour de HPL

HPL se met à jour tout seul : les amis installent l'appli une fois depuis la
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

1. Créer une Release sur github.com avec un nouveau tag `vX.Y.Z`, strictement
   plus élevé que le précédent (ex. `v0.2.0` après `v0.1.0`).
2. La CI (job Windows) prend la version du tag (sans le `v`) comme version de
   l'appli, construit l'installateur NSIS, le signe, puis attache à la Release :
   l'installateur `.exe`, sa signature `.exe.sig` et `latest.json`.
3. Les applis installées lisent
   `https://github.com/twikles/hpl/releases/latest/download/latest.json`
   et proposent la mise à jour si la version est plus récente.

La Release doit être publiée (pas en brouillon ni « pre-release ») pour que
l'adresse `latest` la désigne.
