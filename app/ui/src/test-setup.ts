import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, vi } from "vitest";

// NumberFlow écrit dans un shadow DOM que jsdom ne sait pas lire : les tests voient le nombre formaté.
vi.mock("@number-flow/react", () => ({
  default: ({ value, locales, format }: { value: number; locales: string; format: Intl.NumberFormatOptions }) =>
    createElement("span", null, new Intl.NumberFormat(locales, format).format(value)),
}));

afterEach(() => {
  cleanup();
  // La file de la barre de filtres est mémorisée : chaque test repart des défauts.
  localStorage.removeItem("hpl.filters");
});
