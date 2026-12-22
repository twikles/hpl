# HPL — application Windows

L'application HPL tourne dans la zone de notification de Windows. Dès que tu entres en sélection des champions, elle récupère la build du champion choisi sur ton serveur HPL et importe runes, sorts d'invocateur et set d'objets dans le client League of Legends. Les pages et sets créés par HPL ont un nom qui commence par `HPL · ` ; HPL ne touche pas aux autres.

Elle n'utilise que l'API officielle du client (LCU) : pas de lecture mémoire, pas d'injection, pas d'overlay.

## Télécharger l'installateur

1. Sur GitHub, onglet **Actions**, ouvre la dernière exécution réussie du workflow **CI** (branche `main`, ou `hpl-phase1` avant la fusion).
2. En bas de la page, section **Artifacts**, télécharge **HPL-windows-installer** (un zip).
3. Dézippe-le : il contient `HPL_0.1.0_x64-setup.exe`.

Le build peut aussi être relancé à la main : **Actions** → **CI** → **Run workflow**.

## Premier lancement

1. Lance `HPL_..._x64-setup.exe`. L'installateur n'est pas signé : Windows SmartScreen affiche « Windows a protégé votre ordinateur ». Clique **Informations complémentaires** puis **Exécuter quand même**.
2. L'installation se fait pour ton utilisateur (pas besoin des droits administrateur). HPL démarre ensuite tout seul.
3. La fenêtre HPL s'ouvre et une icône **H** apparaît dans la zone de notification. Fermer la fenêtre la cache seulement : clic gauche sur l'icône pour la rouvrir, clic droit → **Quitter** pour arrêter HPL.
4. Par défaut HPL se lance au démarrage de Windows (fenêtre cachée). Ça se désactive dans **Réglages**.
5. Les noms (champions, runes, objets) viennent de Data Dragon. Si Internet n'est pas encore disponible, HPL fonctionne quand même (« Champion 103 » au lieu du nom) et réessaie tout seul (après 5 s, 15 s, 1 min, puis toutes les 5 min) ; les noms apparaissent dès que le chargement réussit.

## Régler l'adresse du serveur

Onglet **Réglages** :

- **Adresse du serveur** : l'URL de ton serveur HPL, par exemple `http://192.168.1.20:8787` (le port par défaut est `8787`, voir `crates/server/README.md`). Valeur par défaut : `http://localhost:8787`. Si tu tapes seulement `192.168.1.20:8787`, HPL ajoute `http://` tout seul (et retire un `/` final).
- **Clé d'accès** : à remplir seulement si le serveur est configuré avec `ACCESS_KEYS` sans `OPEN_ACCESS` ; avec l’accès ouvert, elle peut rester vide. C'est une des clés de cette liste, envoyée dans l'en-tête `x-hpl-key`. Ce n'est **pas** la clé de l'API Riot, qui reste uniquement sur le serveur.
- **Import automatique**, touche du **Flash** (D ou F), **Lancer au démarrage de Windows**.

Clique **Enregistrer** : les réglages s'appliquent tout de suite ; si l'adresse ou la clé a changé, la build en cours est redemandée au serveur. Ils sont stockés dans `%APPDATA%\fr.hpl.app\settings.json`.

Si le serveur est injoignable, l'écran Sélection affiche « Serveur de stats injoignable. Vérifie l'adresse dans Réglages. » HPL réessaie tout seul (après 5 s, 15 s, 30 s, puis toutes les minutes) tant que le champion ne change pas ; le bouton **Réessayer** relance la demande tout de suite.

## Notes personnelles

Sur l'écran **Joueur** et en **Partie en cours**, tu peux noter quelques mots sur un joueur ; ils réapparaissent quand tu le recroises. Tout reste sur ton PC, dans `%APPDATA%\fr.hpl.app\notes.json` (500 notes de 500 caractères au plus). Si ce fichier devient illisible, HPL en garde une copie (`notes.corrupt-N.json`) avant d'en écrire un nouveau.

## Journaux

HPL écrit un journal par jour dans `%LOCALAPPDATA%\fr.hpl.app\logs\` (fichiers `hpl.AAAA-MM-JJ.log`, les 7 derniers sont gardés). C'est le premier endroit où regarder si quelque chose ne marche pas. La clé d'accès n'y apparaît jamais.

## Développement

Le cœur (connexion au client, orchestrateur) est la bibliothèque `crates/lcu`, testée sous Linux. Ici, `app/src-tauri` n'est qu'une coque :

```sh
npm ci --prefix app/ui
cargo check -p hpl-app          # sous Linux : paquets webkit2gtk-4.1, gtk3, ayatana-appindicator, rsvg
cd app/src-tauri && npx @tauri-apps/cli@2.13.1 build   # sous Windows : produit l'installateur NSIS
```

L'installateur sort dans `target/release/bundle/nsis/` (à la racine du workspace).

## Tests manuels sous Windows

À dérouler avant chaque version. Résultat attendu en dessous de chaque cas.

1. **App ouverte avant le client.** Lance HPL, puis le client League.
   L'en-tête passe de « client non détecté » à « client connecté » en quelques secondes, sans rien toucher.
2. **Redémarrage du client.** Client connecté, ferme complètement le client puis relance-le.
   HPL repasse à « client non détecté », puis se reconnecte tout seul (environ 5 s après le démarrage du client).
3. **Partie normale en blind pick (pas de rôle).** Choisis un champion.
   La build affichée correspond au rôle le plus joué du champion ; les boutons de rôle permettent d'en choisir un autre ; l'import automatique crée la page `HPL · <Champion> <Rôle>`.
4. **Classée avec rôle.** En sélection classée, verrouille un champion.
   « rôle assigné : … » correspond à ton poste ; runes, sorts (Flash sur la touche réglée) et set d'objets `HPL · …` sont importés une seule fois.
5. **Échange après verrouillage.** Échange ton champion avec un coéquipier après le verrouillage.
   L'écran passe au nouveau champion et l'import se refait une fois pour lui.
6. **Pages de runes pleines.** Remplis tous les emplacements de pages de runes avec tes propres pages, puis entre en sélection.
   HPL réécrit la page courante modifiable (elle prend le nom `HPL · …`) au lieu d'échouer, et ne touche à aucune autre page. Si l'écriture échoue, la page courante reste telle quelle.
7. **Serveur arrêté.** Arrête le serveur HPL (`docker compose stop`), puis entre en sélection.
   Message « Serveur de stats injoignable. Vérifie l'adresse dans Réglages. », aucune erreur ni plantage. Relance le serveur : la build réapparaît toute seule en moins d'une minute (ou tout de suite avec le bouton **Réessayer**), sans changer de champion.
8. **Mauvaise adresse corrigée.** En sélection, mets une mauvaise adresse dans Réglages, puis corrige-la et enregistre.
   La build réapparaît dans la foulée, sans changer de champion.
9. **Nom de page long.** Joue un champion au nom long dans un rôle long (ex. `HPL · Nunu et Willump Support`).
   La page de runes et le set d'objets sont créés ; vérifie que le nom affiché dans le client n'est pas refusé (sinon noter la longueur maximale acceptée).
10. **ARAM / modes sans action de choix.** En ARAM (ou un mode où le champion est attribué sans action de choix), l'import automatique ne se déclenche pas : c'est attendu. Le bouton **Importer runes, sorts et objets** fonctionne, lui.
11. **Fin de partie classée.** HPL ouvert avant la sélection, joue une classée jusqu'au bout.
   L'écran **Récap** s'ouvre (si tu étais sur Accueil ou Sélection) ; compare ses chiffres à ceux du client. Les LP gagnés ou perdus s'ajoutent en moins de 30 s, la note après quelques minutes (**Réessayer**). Les formes du client n'ont jamais été vérifiées sur une vraie partie : noter tout « inconnu ».
12. **Note sur un joueur.** Écris une note sur un joueur, quitte HPL, relance-le et rouvre ce joueur.
   La note est toujours là. Aucune note n'est proposée sur tes propres comptes.
