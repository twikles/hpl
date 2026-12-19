import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
  // La file de la barre de filtres est mémorisée : chaque test repart des défauts.
  localStorage.removeItem("hpl.filters");
});
