# HPL — serveur de statistiques

Le serveur explore les parties classées solo/duo (file 420) EUW de tous les rangs (Fer à Challenger), agrège les builds par champion et par rôle, et les expose en JSON à l'application HPL.

Chaque partie garde le rang du joueur exploré dont elle vient (approximation : le matchmaking réunit des joueurs de niveau proche). `GET /v1/stats/{championId}?role=mid&tier=GOLD` ne garde que les parties de ce rang et au-dessus ; valeurs de `tier` : `ALL` (tout, fer et bronze compris), `SILVER`, `GOLD`, `PLATINUM`, `EMERALD`, `DIAMOND`, `MASTER`. Sans `tier`, c'est `DIAMOND` (comportement d'avant les tranches) ; une autre valeur répond 400. `max` (facultatif) borne la tranche par le haut, palier inclus : `tier=SILVER&max=GOLD` = argent et or seulement ; valeurs : `IRON` … `CHALLENGER`, au moins le palier de `tier`, sinon 400. Sans `max`, pas de borne (rétrocompatible). La réponse le renvoie dans `bracketMax` (`null` sans borne). Une base existante est migrée au démarrage : ses parties comptent comme Diamant.

### Profils et historique

- `GET /v1/profile/{nom}/{tag}` : compte (account-v1), niveau et icône (summoner-v4), rangs solo/duo et flexible (league-v4), champions les plus joués et winrate sur les 20 dernières parties. Riot ID inconnu : 404 `{"error":"not_found","message":"Joueur introuvable : Nom#TAG"}`.
- `GET /v1/history/{puuid}?start=0&count=10` : parties récentes, toutes files, avec les dix joueurs (10 par défaut, `count` 20 max). Seules les parties lues pour un profil ou un historique sont gardées en base sous forme compacte (le crawler n'en stocke aucune), 30 jours, purgées par lots. `expect={gameId}` (facultatif, récap de fin de partie) : si la page en cache n'a pas cette partie et date de plus de 20 s, elle est redemandée à Riot.
- `GET /v1/lp/{puuid}` : courbe de LP solo/duo. Un relevé est pris à chaque profil consulté (sauf s'il est identique au précédent de moins de 10 min) et toutes les 30 min pour les joueurs consultés dans les 7 derniers jours (seulement s'il a changé).

### Moyennes d'un champion

- `GET /v1/damage-mix` : dégâts moyens par partie de chaque champion, physiques, magiques et bruts, sur les patchs stockés ; aucun appel Riot. Un champion à moins de 20 parties n'y est pas ; la table se remplit avec les nouvelles parties.
- `GET /v1/champion/{championId}/averages?role=&tier=&max=` : moyennes par partie (éliminations, morts, assistances, durée) et par minute (sbires, or, dégâts, vision) sur les parties classées solo stockées, hors parties annulées ; aucun appel Riot. Sans `role`, le rôle le plus joué. Sous `MIN_GAMES` parties : `lowData: true`, ou le patch précédent s'il en a plus (`fromPreviousPatch: true`). Rien d'exploitable : 404 `{"error":"no_data"}`.

### Saison d'un joueur

Stats par champion et par rôle sur **toute la saison**, pour les joueurs qui le demandent (comptes liés, amis).

- `POST /v1/season/{puuid}/import` : demande l'import (ou le rafraîchit) et renvoie la progression : `state` (`listing`, `importing`, `complete`, `not_requested`, `full` = plus de place, `disabled`), `seasonStart`, `total`, `imported`, `pending`, `unavailable`, `truncated`, `syncedAt`.
- `GET /v1/season/{puuid}/import` : la même progression, sans rien demander.
- `DELETE /v1/season/{puuid}/import` : ne plus suivre ce joueur ; ses lignes sont effacées et la place libérée.
- `GET /v1/season/{puuid}?queue=420` : bilan des parties déjà importées (annulées exclues) : parties, victoires, défaites, KDA, champions, rôles, et la progression dans `import`. Sans `queue`, seules les files de la Faille comptent (400, 420, 430, 440, 490) ; `queue` accepte les mêmes files que l'historique, sinon 400. Aucun appel Riot.

**Places.** Seul `POST` garde un joueur suivi : une simple lecture ne prolonge rien. Demandé mais jamais lu, il perd sa place après 1 jour ; sinon après 30 jours sans nouvelle demande. Au plus 40 nouveaux joueurs distincts par heure (`state: "throttled"` au-delà), tous appelants confondus ; redemander un joueur suivi ou déjà compté dans l'heure ne coûte rien ; le compteur repart à zéro au redémarrage.

**Fonctionnement.** Une tâche de fond liste toutes les parties depuis le début de saison (match-v5, 100 ids par appel), puis les télécharge une à une, les plus récentes d'abord, les joueurs à tour de rôle. Elle cherche les nouvelles parties toutes les 30 min (ou à la demande, si la dernière lecture a plus de 2 min). La file d'attente est en base : un redémarrage reprend où il en était, sans retélécharger. Une partie déjà en cache (historique) ou partagée avec un autre joueur suivi ne coûte pas d'appel. Une partie en échec passe derrière les autres ; après 3 échecs elle est abandonnée si Riot la refuse (404 tout de suite, réponse illisible, autre refus), mise de côté 6 h si la cause peut passer (clé, erreur serveur 5xx, réseau).

**Quota.** Les demandes des joueurs passent d'abord, et crawler + import restent sous 70 % des fenêtres. Seul, l'import fait environ 35 requêtes par minute ; quand le crawler tourne, au plus une sur trois, environ 12. Une saison de 500 parties prend donc environ 15 min (45 avec le crawler), 1000 parties 30 min (1 h 30 avec le crawler).

**Réglages** (`.env`) :

| Variable | Défaut | Rôle |
|---|---|---|
| `SEASON_START` | `2026-01-08` | Début de saison (`AAAA-MM-JJ`, minuit UTC). Le 8 janvier 2026 est la sortie du patch 26.1 d'après la presse spécialisée (pas de page Riot trouvée). La saison suivante peut être ajoutée d'avance, dès que Riot donne sa date : `2026-01-08,AAAA-MM-JJ`. Elle démarre ce jour-là sans redémarrage : les parties de l'ancienne sont alors effacées et la nouvelle est listée. **À compléter avant chaque nouvelle saison** (voir `docs/RELEASE.md`). |
| `SEASON_MAX_PLAYERS` | `40` | Joueurs suivis en même temps (0 désactive l'import). |
| `SEASON_MAX_MATCHES` | `2000` | Parties gardées par joueur, les plus récentes. |

**Conservation.** Une ligne compacte par joueur et par partie (champion, rôle, résultat, KDA, sbires ; aucun nom), indépendante de `SUMMARY_KEEP_DAYS`. Environ 13 Mo au maximum avec les réglages par défaut. Après 180 jours sans demande, les lignes d'un joueur sont effacées (1 jour s'il n'a jamais été lu), même avec `SEASON_MAX_PLAYERS=0`. `forget` et `purge-all` les effacent aussi.

**Retour arrière.** La base de la version 8 déclare qu'un serveur en version 7 « tolérante » (celui qui lit `schema_compat`) peut l'ouvrir ; il ignore les tables de saison. Déployer ce serveur-là avant celui-ci. Un `forget` fait avec l'ancien binaire est rattrapé au démarrage suivant ; un `purge-all` fait avec lui n'efface pas les tables de saison.

**Côté appli.** Le hook `useSeasonStats(puuid, queues)` (`app/ui/src/components/season/useSeasonStats.ts`) demande l'import, puis relit toutes les 10 s tant qu'il avance (abandon après 5 échecs de suite ou 10 min sans progression). Il rend `{ stats, error }` ; `stats.import` porte la progression (`imported / total`). Le total est provisoire tant que `state` vaut `listing`. Un serveur plus ancien répond par une erreur, affichée dans `error`. Changer de file ne refait que la lecture. Le tableau de bord l'utilise pour le compte actif ; les autres comptes liés sont demandés une fois par lancement (`linked-seasons.ts`), et retirer un compte envoie le `DELETE`.

### ARAM et Flex

- `GET /v1/modes/{aram|flex}/tierlist?role=` : pour le patch courant, parties collectées (`matches`, `sinceMs`) et, par champion, parties, victoires, présence et pentakills. Les champions sous `MIN_GAMES` parties sont omis. `role` ne compte qu'en Flex.
- `GET /v1/modes/{aram|flex}/champion/{championId}?role=` : les mêmes chiffres pour un champion (`lowData` sous `MIN_GAMES`), puis objets finaux, keystones et sorts d'invocateur d'au moins 30 parties. Les chronologies ne sont pas lues : il n'y a pas d'ordre d'achat.

Une file sans données répond vide, jamais avec des chiffres solo. Files collectées : 450 (ARAM) et 440 (Flex) seulement, ni Arena ni ARAM à augments ; remakes et parties de moins de 5 min exclus. L'échantillon vient des joueurs que le crawler suit (la moitié des joueurs explorés sont Diamant ou plus) : ce n'est pas un tirage au hasard, et il n'y a pas de filtre de rang.

**Coût.** `MODES_SHARE_PERCENT` (défaut `10`, `0` = arrêt, `20` au plus) est la part des appels du crawler donnée à ces deux files, prise sur le solo : sur toute fenêtre de 2 min, au plus cette part des appels réellement faits par le crawler, et au plus 7 appels à 10 % avec `RATE_LIMITS=20:1,100:120` (environ 5 000 par jour). Deux passages ARAM pour un Flex, sur le joueur que le crawl solo vient de lire : une liste (20 parties au plus), puis un appel par partie inconnue ; les parties pas encore lues sont gardées pour les passages suivants, avant toute nouvelle liste. Une partie en erreur serveur ou en délai dépassé n'est pas écartée. À 1 % avec ces limites, aucun appel n'est possible : le serveur le signale au démarrage. `/v1/meta` (porteurs d'une clé seulement) donne dans `modes` la part et les appels par file depuis le démarrage.

**Délai estimé** (calcul au mieux, non mesuré : les joueurs du crawl solo jouent peu en Flex, et un import de saison réduit les appels du crawler) pour 100 parties par champion sur un patch, réglages par défaut et crawler actif en continu : environ 2 jours en ARAM ; en Flex, environ 4 jours pour les champions courants, tous rôles confondus, et bien plus par rôle ou pour les champions rares.

### Signalements des applications
`POST /v1/reports` (même clé que le reste) reçoit « Signaler un problème » et les erreurs
remontées par les applications. Un fichier JSON par signalement dans `reports/` à côté de la base
(`REPORTS_DIR` pour un autre dossier) ; aucune route ne les rend, on les lit sur le serveur.
Clés, mots de passe, noms d'utilisateur, puuid et Riot ID sont masqués par l'application puis par
le serveur. Bornes : 64 Kio par envoi, 30 par heure, 200 fichiers, 8 Mio, 30 jours.

### Ce qui est conservé

- Parties solo/duo : les agrégats et les builds par partie, pour les patchs gardés (`KEEP_PATCHES`).
- `apex_games` : pour les parties de joueurs Maître et au-dessus, le **puuid** du joueur avec champion, rôle, résultat et KDA. Effacé à l'oubli d'un joueur (`forget`), par `purge-all` et avec les patchs purgés.
- ARAM et Flex (`mode_matches`, `mode_picks`, `mode_choices`) : identifiants de parties et totaux par champion, sans aucun puuid. Effacés avec les patchs purgés et par `purge-all`.
- Profils, historiques, LP et saisons des joueurs consultés : voir les sections ci-dessus.

### Cache et quota Riot

Profil et historique restent 2 min en cache. Quota Riot atteint : 503 `{"error":"rate_limited"}`. Les requêtes des joueurs passent avant le crawler : le crawler s'étale régulièrement sur chaque fenêtre de `RATE_LIMITS` (70 % au plus, soit ~70 appels sur 100 par 2 min) et attend tant qu'une requête d'un joueur patiente ; les 30 % restants sont réservés aux joueurs. Un profil coûte au plus 3 appels + 10 corps de match.

## Installation sur le serveur maison

Prérequis : Docker et Docker Compose, plus une clé développeur Riot (https://developer.riotgames.com).

```sh
cd crates/server
cp ../../.env.example .env      # puis éditer .env
# renseigner RIOT_API_KEY=RGAPI-... dans .env
mkdir -p data && sudo chown 10001:10001 data   # le conteneur tourne en uid 10001
docker compose up -d --build
```

Vérification :

```sh
curl -s localhost:8787/health      # {"ok":true}
curl -s localhost:8787/v1/meta     # patch courant, nombre de parties (total et par tranche), état du crawler
```

`.env` n'est jamais commité (il est ignoré par git). La clé Riot ne doit se trouver que dans ce fichier.

Valeurs possibles de `crawler.status` dans `/v1/meta` : `"ok"`, `"auth_error"` (clé Riot refusée ou expirée), `"rate_limited"` (limite de requêtes Riot atteinte, le crawler attend), `"idle"` (au démarrage, ou plus aucun joueur à explorer pour l'instant).

Les variables (`PLATFORM`, `REGIONAL`, `MIN_GAMES`, `RATE_LIMITS`, `ACCESS_KEYS`, `CRAWLER_ENABLED`, …) sont documentées dans `.env.example`. Si `ACCESS_KEYS` n'est pas vide, les requêtes doivent envoyer l'en-tête `x-hpl-key`.

**Régions.** Le serveur sert la région de `PLATFORM` (EUW) et la Corée : `?region=euw|kr` sur toute route `/v1` (absent = EUW). Riot compte ses limites par région : la Corée a son limiteur, sa collecte et sa base (`hpl-kr.db`), et la base EUW n'est pas migrée. `KR_CRAWLER_ENABLED=false` arrête la collecte coréenne, `KR_ENABLED=false` ne la sert plus (réponse 503 `region_unavailable`). `forget` et `purge-all` agissent sur les deux bases.

**Pro Builds.** `GET /v1/pros` et `GET /v1/pros/builds/{champion}?role=&from=euw|kr&limit=` lisent les parties gardées (30 jours) des comptes listés dans `pros/` (source Leaguepedia, à citer). La collecte fait au plus un appel Riot toutes les 12 s par région (10 sur les 100 appels par 2 minutes de la clé) ; elle suit le crawler (`CRAWLER_ENABLED`) et se coupe par `PRO_BUILDS_ENABLED=false`.

Avec `OPEN_ACCESS=true`, une requête sans clé (ou avec une clé inconnue) est servie elle aussi, avec toutes les fonctions, dans les plafonds `ANON_*` de `.env.example` ; les porteurs d'une clé n'y sont pas soumis et ne sont pas mis en attente derrière elle. Au-delà d'un plafond : 429, ou 503 `rate_limited` pour le budget Riot. Les compteurs du crawler ne sont montrés qu'aux porteurs d'une clé. Les limites par adresse supposent un relais qui pose `X-Forwarded-For` (Tailscale Funnel) : sans lui l'en-tête se falsifie et seuls les plafonds globaux tiennent.

## Sur Windows (Docker Desktop)

Pour faire tourner le serveur sur ton PC Windows (par exemple le même que celui où tu joues). Prérequis : [Docker Desktop](https://www.docker.com/products/docker-desktop/) installé et démarré (moteur WSL 2, le choix par défaut), et Git pour Windows. Dans PowerShell :

```powershell
git clone https://github.com/twikles/hpl.git
cd hpl
cd crates\server
copy ..\..\.env.example .env
notepad .env                     # renseigner RIOT_API_KEY=RGAPI-..., enregistrer, fermer
mkdir data
docker compose up -d --build     # le premier build prend plusieurs minutes
curl.exe http://localhost:8787/v1/meta
```

- Pas de `chown` sous Docker Desktop : les dossiers Windows partagés avec un conteneur ne gardent pas les propriétaires Unix, le conteneur (uid 10001) peut écrire dans `data`. Voir le dépannage si ce n'est pas le cas.
- Utilise bien `curl.exe` : dans Windows PowerShell 5, `curl` tout court est un alias d'`Invoke-WebRequest`.
- Dans l'application HPL, onglet **Réglages**, mets l'adresse `http://localhost:8787` (valeur par défaut). Depuis un autre PC du réseau, utilise l'adresse IP de ce PC (`ipconfig`), par exemple `http://192.168.1.20:8787` ; le pare-feu Windows peut demander d'autoriser Docker.
- Le serveur redémarre avec Docker Desktop (`restart: unless-stopped`) ; Docker Desktop doit donc être lancé au démarrage de Windows (réglage **Start Docker Desktop when you sign in**).
- Mises à jour : `git pull` puis `docker compose up -d --build` dans `crates\server`.

## Renouveler la clé de développement (valable 24 h)

Une clé développeur Riot expire au bout de 24 h. Quand elle expire, `/v1/meta` indique `crawler.status = "auth_error"` et le crawler se met en pause (nouvel essai toutes les 10 minutes). Pour la renouveler :

1. Générer une nouvelle clé sur le portail développeur Riot.
2. La remplacer dans `crates/server/.env`.
3. Redémarrer : `docker compose up -d` (le conteneur est recréé avec le nouvel environnement).

## Où sont les données

La base SQLite est dans `crates/server/data/hpl.db` (volume `./data` monté sur `/data` dans le conteneur) ; la Corée a la sienne, `hpl-kr.db`, à côté. Pour repartir de zéro, arrêter le conteneur et supprimer le dossier.

## Sauvegardes

Le serveur sauvegarde lui-même chaque base une fois par jour, sans s'arrêter (sauvegarde SQLite en ligne), dans `backups/` à côté de la base (`hpl-AAAAMMJJ-HHMMSS.db`, heure UTC). Chaque copie est vérifiée (`quick_check`) avant d'être gardée ; le dossier et les fichiers ne sont lisibles que par le serveur. Rien n'est écrit s'il resterait moins de 2 Gio libres.

| Variable | Défaut | Rôle |
|---|---|---|
| `BACKUP_DIR` | `backups` à côté de `DB_PATH` | Dossier des copies, des deux régions. |
| `BACKUP_KEEP` | `7` | Copies gardées par base (`0` = aucune sauvegarde). |

**Restaurer** : arrêter le serveur, mettre la copie à la place de la base, supprimer les fichiers `-wal` et `-shm` de l'ancienne, redémarrer. `forget` et `purge-all` suppriment aussi les sauvegardes (un effacement doit atteindre les copies) ; le serveur en refait une dans la minute s'il tourne, sinon à son démarrage. Ces copies sont sur le même disque que la base : elles ne protègent pas d'une panne du disque.

## Effacer un joueur ou un appareil

À faire sur la demande d'une personne, **le serveur restant en marche** :

```sh
hpl-server forget "Nom#TAG"                                          # ou le puuid
docker compose exec hpl-server hpl-server forget "Nom#TAG"           # sous Docker
```

La commande se lance avec le même environnement que le serveur (`DB_PATH`, `BACKUP_DIR`, `RIOT_API_KEY` pour retrouver le puuid d'un Riot ID). Elle agit sur les deux régions :

1. efface ses relevés de LP, son suivi, ses parties stockées (chronologies comprises), ses lignes de saison, de classement et de pro, puis **toutes** les sauvegardes ;
2. inscrit le puuid sur la liste d'exclusion : plus rien sur lui n'est écrit, y compris quand quelqu'un consulte son profil. Celui-ci est alors lu chez Riot et gardé en mémoire le temps du cache ; une partie où il figure n'est pas stockée (sa chronologie n'est donc plus proposée à ses coéquipiers).

Ce qui était déjà en mémoire (profil, historique, performances d'un coéquipier) disparaît en 2 minutes au plus ; redémarrer le serveur l'efface tout de suite. Si une sauvegarde était en cours pendant la commande, la relancer une minute après. Les signalements d'application ne contiennent ni puuid ni Riot ID. `purge-all --yes` (tout effacer) exige, lui, un serveur arrêté.

Un appareil (empreinte de son secret, nom, dates) : `hpl-server device list`, puis `hpl-server device delete <code>`.

## Durées de conservation

| Donnée | Durée |
|---|---|
| Joueurs consultés (suivi) et leur courbe de LP | 365 jours après la dernière consultation. Les LP ne sont relevés que 7 jours après une consultation. |
| Appareils | 365 jours sans être vus. |
| Résumés et chronologies des parties | 365 jours après la partie (`SUMMARY_KEEP_DAYS`). |
| Agrégats et builds par partie | patch courant et précédent (`KEEP_PATCHES`) ; les totaux sans joueur plus longtemps. |
| Parties des joueurs Maître et au-dessus (`apex_games`, avec puuid) | patch courant et précédent. |
| File du crawler (puuid, palier) | 14 jours après que le joueur n'est plus listé. |
| Classements (`ladder_entries`, `ladder_names`) | remplacés à chaque relecture ; un nom sorti des listes est retiré après environ 7 jours. |
| Lignes de saison | 180 jours sans demande (1 jour si jamais lues), ou à la nouvelle saison. |
| Parties des comptes pro | 30 jours. |
| Signalements d'application | 30 jours (purge au démarrage puis chaque heure). |
| Sauvegardes | les 7 dernières quotidiennes (`BACKUP_KEEP`). Une donnée purgée y reste donc jusqu'à 7 jours de plus. |
| Liste d'exclusion (puuid, date) | sans limite. |
| Caches en mémoire | partie en cours 20 s (2 min pour les amis), profil et historique 2 min, performances 60 s, rangs d'une partie terminée et tier list 10 min, statistiques 15 min, maîtrise 30 min, rotation 24 h. |

Les purges à 365 jours (suivi, LP, appareils, parties) passent environ 30 minutes après le démarrage, puis une fois par jour. Celles de la collecte (agrégats, apex, file, noms de classement) et des comptes pro ne tournent que si la collecte est active (`CRAWLER_ENABLED`).

Les parties personnalisées (file 0 et 31xx) ne sont ni stockées ni servies ; celles qu'un ancien serveur avait gardées sont supprimées au démarrage.

## Surveillance

Le serveur signale dans ses logs (`alerte : …` puis `terminé : …`) : collecte sans rien de neuf depuis 30 minutes, clé Riot refusée, moins de 5 Gio libres, sauvegarde ratée. `GET /v1/status` en donne le détail ; il exige une clé d'accès, même avec `OPEN_ACCESS=true`. L'application affiche ces alertes dans la carte « Serveur » de l'accueil (les codes seulement, champ `crawler.alerts` de `/v1/home` et `/v1/meta`). Aucun service externe.

## Appareils approuvés

`DEVICE_GATE` limite le serveur aux appareils approuvés, sans rien à saisir : chaque application crée un secret au premier lancement (fichier `device-id` de son dossier) et le joint à ses demandes ; le serveur n'en garde que l'empreinte SHA-256, dont les 12 premiers caractères font le « code » de l'appareil.

| Valeur | Effet |
|---|---|
| `off` (défaut) | Rien n'est enregistré ni refusé. |
| `observe` | Les appareils sont enregistrés « en attente », rien n'est refusé. |
| `enforce` | Avec `OPEN_ACCESS=true` : sans clé d'accès, seuls les appareils approuvés passent sur `/v1`. |

`/health` reste public. Une clé d'accès valide (`ACCESS_KEYS`) passe toujours, sauf sur un appareil révoqué. En `enforce`, une application trop ancienne pour se présenter est refusée (`401 device_required`) : elle reste capable de se mettre à jour. Inscriptions : 5 nouvelles par heure et par adresse, 30 par jour, 50 en attente au plus (une attente non revue depuis un jour laisse sa place).

**Activer, sans risque de se retrouver dehors** :

1. `DEVICE_GATE=observe`, redémarrer, mettre à jour les applications et les ouvrir une fois.
2. Sur le serveur (le service reste en marche), désigner l'appareil administrateur ; son code est dans Réglages, « Appareils » :

   ```sh
   hpl-server device list
   hpl-server device admin <code>
   ```

3. Dans l'application administrateur (Réglages, « Appareils »), approuver les autres. La ligne « demandes d'applis trop anciennes » doit rester à zéro après le redémarrage.
4. `DEVICE_GATE=enforce`, redémarrer.

Revenir en arrière : `DEVICE_GATE=off` et redémarrer. En secours : `hpl-server device approve|revoke|delete <code>`.

## Dépannage

- `unable to open database file` dans les logs, et le conteneur redémarre en boucle : le dossier `data` n'appartient pas à l'utilisateur du conteneur (uid 10001). Corriger avec `sudo chown 10001:10001 crates/server/data`, puis `docker compose up -d`.
- Même erreur sous Windows (Docker Desktop) : en principe le partage de fichiers de Docker Desktop ignore les propriétaires et laisse écrire le conteneur, mais ça n'a pas été vérifié sur toutes les configurations. Vérifie que le dossier `crates\server\data` existe et que le dépôt n'est pas dans un dossier synchronisé (OneDrive). En dernier recours, remplace dans `docker-compose.yml` la ligne `- ./data:/data` par `- hpl-data:/data` et ajoute à la fin du fichier `volumes:` puis, en dessous, `  hpl-data:` (volume géré par Docker ; la base n'est alors plus visible dans `data`, sauvegarde, serveur arrêté, avec `docker compose cp hpl-server:/data/. ./sauvegarde`).

## Lire les logs

```sh
docker compose logs -f hpl-server
```

Le niveau de log se règle avec la variable `RUST_LOG` (par défaut `info`, par exemple `RUST_LOG=debug`). La clé Riot n'apparaît jamais dans les logs.

## Arrêt

`docker compose down` envoie SIGTERM : le crawler s'arrête proprement et le serveur termine les requêtes en cours.
