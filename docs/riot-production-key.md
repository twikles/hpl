# Demande de clé de production Riot

Portail : https://developer.riotgames.com → « Register Product » → « Production Key ».
C'est toi qui la déposes. Les textes ci-dessous sont en anglais, à copier.

## Avant de déposer

- Une page web publique qui présente HPL, avec les deux textes ci-dessous (conditions, confidentialité). Elle reste à mettre en ligne.
- Des captures de l'application.
- Le fichier de vérification `riot.txt` que le portail demande de placer sur le site.
- Riot peut refuser un produit privé ou demander des changements ; la réponse peut prendre des semaines.

## Product name

HPL

## Product description

HPL is a free Windows companion app for League of Legends, currently used by a small group of friends on EUW. It shows match history, champion statistics, tier lists and builds computed from matches collected through the official Riot API, and, during champion select, can import runes, summoner spells and item sets through the local League Client API when the player asks for it or enables auto-import.

## APIs used

account-v1, summoner-v4, league-v4, match-v5, champion-mastery-v4, champion-v3 (rotation), spectator-v5, Data Dragon, and local League Client endpoints (champion select, collection, rune pages, item sets).

(À vérifier contre `crates/server/src/riot` avant l'envoi.)

## Policy statement

The app never reads game memory, never automates gameplay, never reveals hidden or anonymised players during champion select, and never calculates an MMR or ELO score of its own. The API key stays on the server and is never shipped to clients. Rate limits are enforced server-side.

## Privacy policy

HPL stores, on its own server, match data returned by the Riot API (PUUIDs, Riot IDs, match statistics, ranks) for at most one year, in order to compute statistics. On the player's computer it stores settings, linked accounts, personal notes and followed players. No data is sold or shared with third parties. No advertising, no tracking. A player can ask for the removal of their data at: <adresse de contact à remplir>.

## Terms of use

HPL is provided free of charge, without warranty. Access may be withdrawn at any time. HPL is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
