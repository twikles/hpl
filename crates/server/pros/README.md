# Comptes pros

Les deux listes viennent de [Leaguepedia](https://lol.fandom.com) (table `Players`), relevées le 2026-12-23, sous licence [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Modifications : seuls les champs joueur, équipe, rôle, région (`euw` ou `kr`) et Riot ID sont gardés, et seuls les joueurs (ni coachs, ni managers, ni streamers). Ces fichiers restent sous la même licence. Toute interface qui les affiche doit citer Leaguepedia (l'API le fournit).

- `pros.json` : Riot ID complets. Comptes **confirmés**.
- `pros-candidats.json` : noms publiés sans `#tag`, tag par défaut supposé (`EUW`, `KR1`). Un candidat n'est retenu que si Riot le trouve **et** qu'il est Maître ou plus dans les classements stockés de sa région ; il est marqué **probable** (il peut s'agir d'un homonyme). Ils sont **écartés par défaut** : ni interrogés, ni servis (ceux déjà stockés ne sont plus servis et la collecte les supprime). `PRO_CANDIDATES=true` les réactive.

**Ajouter ou retirer un compte** : ajouter ou supprimer une entrée de `accounts`, puis reconstruire le serveur. Un compte retiré perd ses parties gardées au démarrage suivant. `hpl-server forget <Nom#TAG>` efface un joueur et l'exclut définitivement, même s'il reste dans ces fichiers.
