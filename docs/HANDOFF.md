> **Depuis le 25/12 : on travaille sur `dev`, `main` est la production (fusion par demande uniquement).
> Voir [CONTRIBUTING.md](../CONTRIBUTING.md) ; les consignes plus bas qui disent de pousser sur `main` sont périmées.**

# HPL — notes de passation (à lire en premier)

Projet perso de l'utilisateur (français, répondre en français) : compagnon League of
Legends « HPL », pour lui puis quelques amis proches. **Décision de l'utilisateur
(2026-12-22)** : refaire les fonctions et l'ergonomie de dpm.lol, toujours sans copier son logo,
ses visuels, ses textes ni son code (ni ses données). S'ajoutent **en dernier** (phase 11 de la
roadmap) : suivi des pros, enregistrement vidéo, collection de skins, overlays en jeu, dans les
limites de Riot, sans lecture mémoire ni automatisation. Le ton attendu :
direct, simple, pas de process lourd ni de long suspense (« c'est pas un projet aussi
sérieux »). L'utilisateur ne veut pas faire de manips techniques : faire un maximum
soi-même, sinon donner UNE commande à coller.

## Architecture (tout en Rust)
- `crates/shared` : types serde + export ts-rs vers `app/ui/src/generated/` (CI vérifie le diff).
- `crates/server` : serveur de stats (axum 0.8, rusqlite). Crawl l'API Riot (EUW1), stocke
  les parties par rang, sert `/v1/stats`, `/v1/meta`, `/v1/profile`, `/v1/history`, `/v1/lp`.
  Docker (`crates/server/Dockerfile`, compose, port 8787, volume `./data`). Clé d'accès
  optionnelle via en-tête `x-hpl-key`.
- `crates/lcu` : client League local (API officielle uniquement : lockfile, WAMP, runes,
  item sets) + orchestrateur de sélection de champion.
- `app/src-tauri` : appli Tauri 2 Windows (tray, autostart, instance unique, updater).
- `app/ui` : React + Vite + TS (palette « Lavande », police Manrope (P0-11), défaites
  en rouge : choix de l'utilisateur, l'ancienne règle « jamais en rouge » est annulée).
Docs utiles : `docs/ROADMAP.md`, `docs/BACKLOG.md`, `docs/RELEASE.md`, `crates/server/README.md`.

## Clés et secrets (ne JAMAIS les écrire ailleurs que dans le `.env` du serveur)
- `RIOT_API_KEY` : clé Riot personnelle (n'expire pas, limites 20/s et 100/2 min, partagées
  entre crawler et requêtes utilisateur — le limiteur réserve 15 % aux joueurs).
  Uniquement dans `crates/server/.env` (ignoré par git). Ne jamais l'afficher ni la
  demander dans un chat.
- `ACCESS_KEYS` : mot de passe du serveur (appli + amis), même fichier.
- Clé de signature des mises à jour de l'appli : secret GitHub `TAURI_SIGNING_PRIVATE_KEY`
  (le mot de passe de la clé est vide, pas de second secret).

## État actuel
- Phase 1 (sélection de champion, import auto runes/sorts/objets), stats par rang (crawl de
  tous les rangs, filtre `tier=` + `max=`, Réglages « Rang des stats », Auto), mises à jour
  automatiques de l'appli, phase 2 (Profil + Historique + courbe de LP) : livrés dans `main`.
- Releases : automatiques. Monter `version` dans `app/src-tauri/tauri.conf.json` ET `Cargo.toml`
  sur `main` ; la CI Windows compile et publie la Release GitHub + `latest.json` signé.
  Dernière : v0.3.0. Les applis installées proposent la mise à jour.
- **Hébergement (18/12)** : le serveur tourne dans un conteneur Hyperlite `hpl` (Debian 12, 3 Go, IP
  Tailscale 100.84.101.115, port 8787, service `hpl.service`). Mise à jour automatique : minuteur
  `hpl-update.timer` (5 min) → si `main` a changé, build `cargo build --release -p hpl-server` puis
  remplacement du binaire, retour arrière si `/health` échoue (`journalctl -u hpl-update`).
  Base copiée depuis le PC Windows ; clé Riot et `ACCESS_KEYS` dans `/etc/hpl/env` du conteneur.
  **Reste à faire par l'utilisateur** : sur son PC Windows, désactiver la tâche planifiée
  « HPL - mise à jour du serveur » et arrêter le serveur Docker local (sinon deux crawlers
  se partagent la même clé Riot).

- **Saison (22/12)** : le serveur importe en fond toute la saison des comptes liés ; le tableau de
  bord s'en sert pour « Performance par champion » et les rôles, et nomme toujours sa source
  (saison, ou N dernières parties). `SEASON_START` est à changer à chaque nouvelle saison
  (`crates/server/README.md`). La base passe en version 8 : le serveur tolérant aux schémas plus
  récents (348869d), déjà installé, permet le retour arrière.

## Roadmap (docs/ROADMAP.md)
Overlays, pros, vidéo et skins : phase 11, après tout le reste. Phase 3 partie en cours, phase 4 tier list/page champion, phase 5 ARAM/Arena,
phase 6 après-partie. Idée validée en attente : récolte d'une 2ᵉ région (Corée) avec la même
clé, après la phase 2, avec choix de région dans l'appli.

## Méthode de travail voulue
Agents en parallèle qui codent, relecture par d'autres agents (challenge), corrections
revérifiées, puis fusion dans `main` (l'utilisateur autorise de tout pousser sur main).
Gates : `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
`cargo test --workspace`, dans `app/ui` : `npm test`, `npm run build`, TS générés à jour.
Reprendre les fonctions et l'ergonomie de dpm.lol, sans copier logo, visuels, textes ni code. Pas
d'API non officielle, pas de lecture mémoire, pas d'automatisation ; overlays seulement en phase 11.

## Pièges connus
- Cloudflare DNS/WARP sur le PC de l'utilisateur cassait la résolution DNS dans Docker :
  le compose force `dns: [1.1.1.1, 8.8.8.8]`.
- Le sandbox de la session cloud n'atteint pas ddragon.leagueoflegends.com ni les blobs
  d'artifacts GitHub ; les Releases GitHub ne peuvent pas être créées depuis cette session.

## Mise à jour de la passation (fin de la session cloud « principale »)
Cette session n'est plus utilisée : l'utilisateur continue dans une autre session.

### À vérifier en premier
- **Test réel de la mise à jour de l'appli** : v0.3.1 a été publiée (CI sur `main`) uniquement pour
  ça. L'utilisateur est en 0.3.0 ; « Rechercher une mise à jour » dans Réglages a déjà répondu
  « HPL est à jour » en 0.3.0 (la lecture de `latest.json` marche). Reste à confirmer que
  « Installer et redémarrer » installe 0.3.1, relance l'appli avec la fenêtre visible et garde les
  réglages. Vérifier aussi que la Release v0.3.1 contient `.exe`, `.exe.sig` et `latest.json`
  (`gh api repos/twikles/hpl/releases/tags/v0.3.1`). Si la CI a échoué, regarder le run de `main`.
- Le serveur ne tourne plus sur le PC Windows (voir « Hébergement »).

### Tâche de nuit (scheduled task `trig_01NUQ3ao21fDEcYF6XfCQaa2`, « HPL amélioration continue »)
Tous les jours à 2 h 34 (Europe/Paris), session fraîche : prend UNE tâche libre de `docs/ROADMAP.md`
(ordre conseillé, propriété des fichiers via `AGENTS.md`), TDD, relecture par un sous-agent sonnet,
fusionne dans `main` si tout est vert, monte la version PATCH si le changement est visible. Elle évite
les branches `task/*` / `improve/*` déjà ouvertes. L'utilisateur a autorisé la fusion directe dans `main`.
Si deux sessions (celle-ci et la nuit) se marchent dessus, préférer la propriété des fichiers d'`AGENTS.md`.

### Publication d'une version
Monter `version` dans `app/src-tauri/tauri.conf.json` ET dans `Cargo.toml` (workspace) sur `main`
(commit « release: HPL x.y.z »). La CI (job `version-check` puis `windows`, après le job `linux`)
construit, signe (secret `TAURI_SIGNING_PRIVATE_KEY`), crée la Release GitHub et y met `.exe`, `.sig`
et `latest.json`. Une session cloud Claude ne peut PAS créer de Release/tag via l'API (bloqué) ; la CI le fait.
Le job Windows ne tourne que pour les publications (pas sur les PR), ce qui garde les PR rapides.

### Préférences de l'utilisateur
- Répondre en français, court, sans jargon ; « fais-le toi » plutôt que de lui faire faire des manips.
- Pas de process lourd : pas d'attente de CI Windows pour fusionner, pas de long suspense.
- Les agents travaillent en parallèle, se relisent et se challengent (relecteur indépendant, puis
  vérification des corrections) avant fusion. Utiliser le modèle sonnet pour les sous-agents.
- Ne jamais lui demander sa clé Riot dans le chat.

### Idées en attente
- Récolte d'une 2ᵉ région (Corée) avec la même clé (quotas par région), choix de région dans l'appli.
- (Fait le 18/12) La VM : finalement un conteneur Hyperlite `hpl` sur antho, voir « État actuel ».
