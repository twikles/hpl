# Feuille de route HPL

Inspiration : les fonctionnalités d'un compagnon type dpm.lol — jamais son nom,
son apparence ni ses données. Pas d'overlay en jeu. Chaque phase est livrée
utilisable, publiée en Release (`vX.Y.Z`) et proposée par la mise à jour auto.

## Phase 1 — Sélection de champion (livrée)
- [x] Détection de la sélection, import auto runes / sorts / objets
- [x] Serveur de stats maison (crawl Riot), interface Lavande
- [ ] Stats par rang (en cours)
- [ ] Mises à jour automatiques de l'appli (en cours)

## Phase 2 — Profil et historique (livrée, branche `improve/phase2-profile`)
- [x] Profil : rang, LP, winrate, champions les plus joués
- [x] Historique des parties + détail (KDA, build, runes, dégâts, or)
- [x] Courbe de LP dans le temps
- [x] Profils des amis (recherche par Riot ID)

## Phase 3 — Partie en cours (dans l'appli, sans overlay)
- Rang, winrate et champion favori de chaque joueur (sélection et partie)
- Séries de victoires / défaites, premières parties sur un champion
- Matchups : contres et bons choix face à l'adversaire de lane

## Phase 4 — Méta et tier list
- Tier list par rôle et par rang, issue de notre base
- Page champion : builds alternatifs, ordre des compétences, matchups, évolution par patch

## Phase 5 — Autres modes
- ARAM et Arena : builds et runes dédiés, import auto

## Phase 6 — Après la partie
- Récap de partie, LP gagnés/perdus, performance comparée à la moyenne du rang

## Méthode
Pour chaque phase : plan détaillé → agents en parallèle par tâche → relecture
de chaque tâche par un autre agent → revue globale → fusion dans `main` →
Release. Contrainte : quota de la clé Riot personnelle (20/s, 100/2 min) — le
profil et la partie en cours coûtent peu ; la tier list attend une base remplie.
