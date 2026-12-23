import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ROLE_BUTTONS } from "../../format";
import RoleFilter from "./RoleFilter";

describe("filtre de voie", () => {
  it("chaque nom accessible commence par le texte visible", () => {
    render(<RoleFilter label="Voie" allLabel="Toutes" value={null} onChange={() => {}} />);
    for (const { short } of ROLE_BUTTONS) {
      expect(screen.getByRole("button", { name: new RegExp(`^${short}`, "i") })).toHaveTextContent(short);
    }
  });
});
