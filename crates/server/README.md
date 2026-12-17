# HPL — serveur de statistiques

Le serveur explore les parties classées solo/duo (file 420) EUW des joueurs Diamant+, agrège les builds par champion et par rôle, et les expose en JSON à l'application HPL.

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
curl -s localhost:8787/v1/meta     # patch courant, nombre de parties, état du crawler
```

`.env` n'est jamais commité (il est ignoré par git). La clé Riot ne doit se trouver que dans ce fichier.

Les variables (`PLATFORM`, `REGIONAL`, `MIN_GAMES`, `RATE_LIMITS`, `ACCESS_KEYS`, `CRAWLER_ENABLED`, …) sont documentées dans `.env.example`. Si `ACCESS_KEYS` n'est pas vide, les requêtes doivent envoyer l'en-tête `x-hpl-key`.

## Renouveler la clé de développement (valable 24 h)

Une clé développeur Riot expire au bout de 24 h. Quand elle expire, `/v1/meta` indique `crawler.status = "authError"` et le crawler se met en pause (nouvel essai toutes les 10 minutes). Pour la renouveler :

1. Générer une nouvelle clé sur le portail développeur Riot.
2. La remplacer dans `crates/server/.env`.
3. Redémarrer : `docker compose up -d` (le conteneur est recréé avec le nouvel environnement).

## Où sont les données

La base SQLite est dans `crates/server/data/hpl.db` (volume `./data` monté sur `/data` dans le conteneur). Pour sauvegarder, copier ce dossier ; pour repartir de zéro, arrêter le conteneur et le supprimer.

## Dépannage

- `unable to open database file` dans les logs, et le conteneur redémarre en boucle : le dossier `data` n'appartient pas à l'utilisateur du conteneur (uid 10001). Corriger avec `sudo chown 10001:10001 crates/server/data`, puis `docker compose up -d`.

## Lire les logs

```sh
docker compose logs -f hpl-server
```

Le niveau de log se règle avec la variable `RUST_LOG` (par défaut `info`, par exemple `RUST_LOG=debug`). La clé Riot n'apparaît jamais dans les logs.

## Arrêt

`docker compose down` envoie SIGTERM : le crawler s'arrête proprement et le serveur termine les requêtes en cours.
