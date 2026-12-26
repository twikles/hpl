// Toutes les feuilles de l'application, dans leur ordre de chargement (main-styles.ts).
// Lue par les tests des styles.
import theme from "./theme.css?raw";
import controls from "./styles/controls.css?raw";
import shell from "./styles/shell.css?raw";
import player from "./styles/player.css?raw";
import meta from "./styles/meta.css?raw";
import fiche from "./styles/fiche.css?raw";

export default [theme, controls, shell, player, meta, fiche].join("\n");
