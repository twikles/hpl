import { expect, it } from "vitest";
import conf from "../../src-tauri/tauri.conf.json";

it("la politique de contenu ferme ce que default-src ne couvre pas, sans script en ligne", () => {
  const rules = Object.fromEntries(
    conf.app.security.csp.split(";").map((rule) => {
      const [name, ...sources] = rule.trim().split(" ");
      return [name, sources.join(" ")];
    }),
  );
  expect(rules).toMatchObject({ "default-src": "'self'", "object-src": "'none'", "base-uri": "'none'", "form-action": "'none'" });
  expect(rules).not.toHaveProperty("script-src");
});
