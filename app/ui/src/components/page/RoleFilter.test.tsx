import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ROLE_LABEL } from "../../format";
import RoleFilter from "./RoleFilter";

describe("filtre de voie", () => {
  it("les voies portent le même nom que sur les autres écrans", () => {
    render(<RoleFilter label="Voie" allLabel="Toutes" value={null} onChange={() => {}} />);
    for (const label of Object.values(ROLE_LABEL)) expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  });
});
