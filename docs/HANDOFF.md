# HPL — notes de passation (à lire en premier)

Projet perso de l'utilisateur (français, répondre en français) : compagnon League of
Legends « HPL », pour lui puis quelques amis proches. Inspiré des fonctionnalités de
dpm.lol/op.gg, jamais de leur nom, look ni données. Pas d'overlay. Le ton attendu :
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
- `app/ui` : React + Vite + TS (palette « Lavande », Inter Tight / JetBrains Mono, défaites
  jamais en rouge).
Docs utiles : `docs/ROADMAP.md`, `docs/BACKLOG.md`, `docs/RELEASE.md`, `crates/server/README.md`.

## Clés et secrets (ne JAMAIS les écrire ailleurs que dans le `.env` du serveur)
- `RIOT_API_KEY` : clé Riot personnelle (n'expire pas, limites 20/s et 100/2 min, partagées
  entre crawler et requêtes utilisateur — le limiteur réserve 30 % aux joueurs).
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
- Depuis le 18/12 le serveur tourne dans un conteneur Hyperlite `hpl` (Tailscale, mise à jour auto depuis `main` toutes les 5 min). Ancien emplacement : PC Windows de l'utilisateur (Docker Desktop, dossier
  `C:\Users\<lui>\hpl`), installé par `scripts/installer-serveur-windows.ps1`, qui crée
  aussi une tâche planifiée de mise à jour de nuit. À migrer vers une VM Linux (voir plus bas).

## Roadmap (docs/ROADMAP.md)
Phase 3 partie en cours (sans overlay), phase 4 tier list/page champion, phase 5 ARAM/Arena,
phase 6 après-partie. Idée validée en attente : récolte d'une 2ᵉ région (Corée) avec la même
clé, après la phase 2, avec choix de région dans l'appli.

## Méthode de travail voulue
Agents en parallèle qui codent, relecture par d'autres agents (challenge), corrections
revérifiées, puis fusion dans `main` (l'utilisateur autorise de tout pousser sur main).
Gates : `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
`cargo test --workspace`, dans `app/ui` : `npm test`, `npm run build`, TS générés à jour.
Ne pas copier dpm.lol/op.gg. Pas d'API non officielle, pas de lecture mémoire, pas d'overlay.

## Migration vers la VM Linux (ce que la nouvelle session doit faire)
1. VM Debian 12 / Ubuntu 24.04 serveur : 2 vCPU, 4 Go RAM, 32 Go disque, IP fixe.
2. Installer Docker, cloner `twikles/hpl`, créer `crates/server/.env` à partir de
   `.env.example` (l'utilisateur saisit lui-même `RIOT_API_KEY` et `ACCESS_KEYS`),
   `docker compose up -d --build` dans `crates/server`.
3. Mise à jour de nuit (cron ou timer systemd) : si `main` a changé, construire la nouvelle
   image AVANT d'arrêter l'ancienne (un échec ne doit pas laisser le serveur arrêté).
4. Récupérer la base existante : dossier `crates/server/data` du PC Windows (`hpl.db`) à
   copier dans la VM avant le premier démarrage (arrêter le serveur Windows avant).
5. Tailscale sur la VM pour les amis (partage de machine) ; le port 8787 n'est pas exposé
   sur Internet.
6. Dans l'appli : Réglages > adresse du serveur = `http://<IP VM ou Tailscale>:8787` + clé d'accès.
7. Ensuite désactiver la tâche planifiée « HPL - mise à jour du serveur » et arrêter le serveur
   Docker du PC Windows.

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
- Le serveur de stats du PC Windows doit être en version ≥ 0.3.0 (Profil/Historique) ; l'installateur
  `scripts/installer-serveur-windows.ps1` le met à jour et programme une tâche nocturne à 5 h.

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
- Pour la VM : l'utilisateur ouvrira une session Claude (remote control) sur la machine qui héberge
  son hyperviseur ; suivre « Migration vers la VM Linux » ci-dessus. Pas de règles imposées par lui
  pour cette session, mais rester prudent : ne créer/modifier que la nouvelle VM.
