// Toutes les feuilles de l'application, dans leur ordre de chargement (main-styles.ts).
// Le thème clair et les tests lisent cette source : une feuille absente d'ici garde
// ses couleurs sombres.
import theme from "./theme.css?raw";
import controls from "./styles/controls.css?raw";
import shell from "./styles/shell.css?raw";
import player from "./styles/player.css?raw";
import meta from "./styles/meta.css?raw";
import fiche from "./styles/fiche.css?raw";
import live from "./styles/live.css?raw";

export default [theme, controls, shell, player, meta, fiche, live].join("\n");
