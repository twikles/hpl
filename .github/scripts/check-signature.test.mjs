// node --test .github/scripts/check-signature.test.mjs
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import { problem } from "./check-signature.mjs";

const b64 = (text) => Buffer.from(text).toString("base64");

/** Une paire de clés et sa façon de signer, au format de Tauri (minisign). */
function signer(id = "12345678") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
  const head = (algo) => Buffer.concat([Buffer.from(algo), Buffer.from(id)]);
  return {
    pubkey: b64(`untrusted comment: test\n${Buffer.concat([head("Ed"), raw]).toString("base64")}\n`),
    sign(file, comment) {
      const sig = sign(null, createHash("blake2b512").update(file).digest(), privateKey);
      const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), privateKey);
      return b64(
        `untrusted comment: x\n${Buffer.concat([head("ED"), sig]).toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`,
      );
    },
  };
}

const file = Buffer.from("installateur");
const comment = "timestamp:1\tfile:HPL.exe\tversion:1.2.3";

test("une signature de la bonne clé, pour la bonne version, passe", () => {
  const k = signer();
  assert.equal(problem(file, k.sign(file, comment), k.pubkey, "1.2.3"), null);
});

test("fichier, clé, version ou commentaire différents : refusé", () => {
  const k = signer();
  const sig = k.sign(file, comment);
  assert.match(problem(Buffer.from("autre"), sig, k.pubkey, "1.2.3"), /ne correspond pas/);
  assert.match(problem(file, sig, signer("87654321").pubkey, "1.2.3"), /autre clé/);
  assert.match(problem(file, sig, signer().pubkey, "1.2.3"), /ne correspond pas/);
  assert.match(problem(file, sig, k.pubkey, "1.2.30"), /version/);
  assert.match(problem(file, k.sign(file, "timestamp:1\tfile:HPL.exe"), k.pubkey, "1.2.3"), /version/);
  const edited = b64(Buffer.from(sig, "base64").toString().replace("version:1.2.3", "version:9.9.9"));
  assert.match(problem(file, edited, k.pubkey, "9.9.9"), /commentaire/);
  assert.match(problem(file, "", k.pubkey, "1.2.3"), /illisible/);
});
