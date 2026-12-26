/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri (Task 15) sert `dist/` ; `demo.html` n'est servi qu'en dev (`npm run dev`).
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true,
    fs: { allow: [".."] } },
  // Jamais d'image intégrée en data: : la CSP de l'application (img-src) la bloquerait.
  build: { outDir: "dist", target: "es2022", assetsInlineLimit: 0 },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    // La feuille de style est lue par les tests du thème ; les autres restent vides.
    css: { include: [/theme\.css/, /styles\//, /(overlay|pages|scene|screens|tools|windows)\.css\?raw/] },
  },
});
