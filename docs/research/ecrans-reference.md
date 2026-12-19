# Écrans de référence (captures de l'utilisateur, 19/12/2026) — fonctions à refaire à la façon HPL

Règle : on reprend l'organisation et les fonctions, jamais le code, les images, l'identité ni les textes d'une autre appli.

## Tier list & builds
Barre : 6 rôles (icônes propres), tranche (Diamant+…), région, patch, interrupteur « hors-méta », recherche champion ; sous-onglets files (Ranked / ARAM / Arena / Duo).
Tableau : rang, champion, voie (rôle + % de jeu sur ce rôle), tier S–D, winrate + écart au patch précédent (vert/rouge), pickrate, parties. Tri par colonne, défilement.
→ HPL : P3-01/P3-02 fournissent l'API ; reste l'écran (P4-01), les 6 rôles, le % par voie, l'interrupteur hors-méta, les files ARAM/Arena/Duo (crawler à étendre, P2/P6).

## Classements
Onglets SoloQ / Flex / OTP / Communauté ; filtres rôle (avec % de répartition), région, tous/pro. Podium top 3 (LP, W/L, parties, KDA, champions) puis tableau : rang, région, joueur, rôle, LP, winrate, KDA, meilleurs champions.
→ HPL : league-v4 (challenger/grandmaster/master) + profils ; tâche à créer (P4-xx). Pas de « pro/streamer » (exclu).

## Tableau de bord (accueil)
En-tête joueur (région, icône, niveau, Riot ID) ; filtre de files (tout/solo/flex/5S/ARAM/normal) + « 30 dernières parties » ; 8 tuiles avec mini-courbes et écart « vs ta moyenne » : KDA, score de performance, KP, CS/min, dégâts/min, part des dégâts, écart d'or à 15 min, écart K+A à 15 min ; carte rang (Émeraude IV, LP, W/L) ; liste de parties (durée, il y a, file, champion, KDA, note/100 + rang MVP/ACE) ; « performance par champion » (W/L, KDA) + répartition par rôle ; faits marquants (triple kill…) ; bloc « parties récentes avec un ami ».
→ HPL : en partie fait (P3-13, P5-02, P5-03 non branché). À faire : tuiles + courbes (P5-04/P5-14), note/100 par partie branchée, écarts à 15 min = timeline (appels Riot en plus, P5-xx), performance par champion, répartition par rôle.

## Hors périmètre (décisions déjà prises ou payant/impossible)
Overlays, enregistrements, « Regarder » (streamers/pros), collections, DPM Lens (analyse payante), Data Studio, Matchups avancés : exclus ou plus tard ; pas de connexion Riot (RSO).
