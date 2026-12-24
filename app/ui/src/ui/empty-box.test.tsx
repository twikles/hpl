import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import EmptyBox from "../components/page/EmptyBox";

describe("bloc vide ou d'erreur", () => {
  it("range les actions à part, sous le message", () => {
    const { container } = render(
      <EmptyBox actions={<button type="button">Réessayer</button>}>
        <p>Rien à montrer</p>
      </EmptyBox>,
    );
    const row = container.querySelector<HTMLElement>(".page-empty > .page-empty-actions")!;
    expect(within(row).getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    expect(screen.getByText("Rien à montrer").compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sans action, rien ne change", () => {
    const { container } = render(<EmptyBox>vide</EmptyBox>);
    expect(container.querySelector(".page-empty-actions")).toBeNull();
  });
});
