import { useEffect, useState } from "react";

export type Theme = "dark" | "light";

/** Préférence d'affichage de cette machine : elle ne va ni au serveur ni à l'application. */
export const THEME_KEY = "hpl.theme";
const SHEET_ID = "theme-light";

export const readTheme = (): Theme => (localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark");

/** Choix gardé, et la feuille claire posée ou retirée en conséquence. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    localStorage.setItem(THEME_KEY, theme);
    let alive = true;
    if (theme === "dark") document.getElementById(SHEET_ID)?.remove();
    else
      Promise.all([import("./light-theme"), import("./theme.css?raw")])
        .then(([{ lightSheet }, css]) => {
          if (!alive || document.getElementById(SHEET_ID)) return;
          const style = document.createElement("style");
          style.id = SHEET_ID;
          style.textContent = lightSheet(css.default);
          document.head.append(style);
        })
        .catch((err: unknown) => console.error("light_theme", err));
    return () => {
      alive = false;
    };
  }, [theme]);
  return [theme, setTheme];
}
