# Règles Riot sur la conservation des données (tâche P2-06)

## Réponse

**Aucune durée maximale de stockage n'a été trouvée** dans les pages officielles consultées : 365 jours n'est donc contredit par aucun texte trouvé. Mais ce qui est écrit impose deux choses : supprimer les données d'un joueur qui exerce son droit à l'oubli quand Riot relaie la demande, et tout supprimer à la fin des conditions d'utilisation. Recommandation : garder 365 jours (usage privé entre amis), prévoir une commande de purge par PUUID et ne conserver que des données de parties, pas d'informations en plus. Non confirmé : la FAQ développeur et les pages match-v5/timeline (voir plus bas), à relire sur le portail avant toute exposition au-delà du cercle d'amis.

## Citations (pages officielles)

- Conditions d'utilisation, https://developer.riotgames.com/terms : « When Riot Games receives a request from an end user to delete their personal data, » … « we will be passing the request to all active developers by sharing a list of identifiers » … « (e.g. accountId) for the end users through Riot Channels. » (Fragments exacts, la page découpe la phrase.) Conséquence : être joignable via le canal développeur et savoir supprimer par identifiant.
- Même page : « As a developer using the Riot Games API, you may have access to personal data subject to the GDPR. » Le PUUID/Riot ID est donc à traiter comme une donnée personnelle.
- Même page, fin des conditions : « Upon termination of these API Terms, You shall immediately cease using the Materials, » … « including without limitation any Game Information in Your possession, » … « as well as delete all of the Game Information in Your possession. » Conséquence : si la clé est révoquée, tout supprimer.
- Même page : interdiction d'utiliser l'API pour « collect any additional information about the Game or Game users » non fournie par l'API, et pour « violate anyone's privacy rights ».
- Politique générale, https://developer.riotgames.com/policies/general : « Products cannot de-anonymize players who cannot reasonably be identified from visible information. » ; « Products should use supported services from Riot Games for data ingestion ». Aucune phrase sur la durée de stockage.
- Portail, https://developer.riotgames.com/docs/portal : « Personal API keys should be used for products that are intended for just the developer or a small private community. » et « You may not run your application for public consumption using a personal key… ». Le serveur doit rester privé (Tailscale, cercle d'amis), ce qui est le cas prévu.

## Indices secondaires (non officiels ou datés)

- Annonce DevRel de 2019 (https://www.riotgames.com/en/DevRel/match-history-retention-Change), lue seulement via un résumé de recherche : historique de parties ramené de 3 à 2 ans, timelines conservées 1 an côté Riot. Cela décrit la rétention de Riot, pas une obligation pour les développeurs ; je n'ai pas relu la page. Intérêt : les timelines ne seront plus récupérables après un an côté Riot.

## Non trouvé / non confirmé

- Durée maximale de stockage des données de match ou de joueur imposée aux développeurs : non trouvé.
- Obligation de rafraîchir ou de purger périodiquement : non trouvé.
- FAQ développeur et textes sur match-v5/timeline (https://developer.riotgames.com/docs/lol, /apis) : non consultés avec succès, non confirmé.
- Règle propre au stockage des PUUID/Riot IDs : non trouvé en dehors du texte RGPD ci-dessus.
- Procédure de contact exacte pour les demandes de suppression : non trouvée (les conditions parlent de « Riot Channels »). Un résumé de recherche cite dpo@riotgames.com pour le RGPD côté joueurs : non vérifié.

## Mesures proposées

1. Garder 365 jours, purge automatique au-delà.
2. Commande/endpoint admin de suppression par PUUID (toutes tables : parties, LP, historique).
3. Ne pas ajouter de données hors API (pas d'identités réelles).
4. Si la clé est révoquée ou si Riot demande l'arrêt : tout supprimer.
5. Relire le portail et la FAQ avant d'ouvrir le serveur à plus que le cercle d'amis.
