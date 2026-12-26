// Vérifie un installateur signé avant de le publier : signature faite avec la
// clé que les applis installées connaissent (tauri.conf.json), et liée à la
// version publiée. Une erreur arrête la publication : les applis gardent alors
// la version en ligne, au lieu d'en recevoir une qu'elles refuseraient.
//
// usage : node check-signature.mjs <installateur> <version> [tauri.conf.json]
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Lignes d'un fichier minisign, que Tauri enveloppe en base64. */
const lines = (b64) => Buffer.from(b64.trim(), "base64").toString("utf8").split(/\r?\n/);

/** Clé Ed25519 brute (32 octets) → objet clé de Node (préfixe SPKI fixe). */
const ed25519 = (raw) =>
  createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });

/** `null` si tout est bon, sinon la raison du refus. */
export function problem(file, signature, pubkey, version) {
  const pub = Buffer.from(lines(pubkey)[1] ?? "", "base64");
  const [, sigLine = "", trusted = "", globalLine = ""] = lines(signature);
  const sig = Buffer.from(sigLine, "base64");
  const global = Buffer.from(globalLine, "base64");
  if (pub.length !== 42 || sig.length !== 74 || global.length !== 64) return "signature illisible";
  if (!sig.subarray(2, 10).equals(pub.subarray(2, 10))) return "signé avec une autre clé que celle des applis installées";
  const key = ed25519(pub.subarray(10));
  // « ED » : la signature porte sur l'empreinte BLAKE2b du fichier.
  const algo = sig.subarray(0, 2).toString();
  if (algo !== "ED" && algo !== "Ed") return "signature d'un type inconnu";
  const signed = algo === "ED" ? createHash("blake2b512").update(file).digest() : file;
  if (!verify(null, signed, key, sig.subarray(10))) return "la signature ne correspond pas au fichier";
  const comment = trusted.replace(/^trusted comment: /, "");
  if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(comment)]), key, global)) return "commentaire signé modifié";
  if (!comment.split("\t").includes(`version:${version}`)) return `signature non liée à la version ${version}`;
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [exe, version, conf = "app/src-tauri/tauri.conf.json"] = process.argv.slice(2);
  const { pubkey } = JSON.parse(readFileSync(conf, "utf8")).plugins.updater;
  const why = problem(readFileSync(exe), readFileSync(`${exe}.sig`, "utf8"), pubkey, version);
  if (why) {
    console.error(`Publication arrêtée : ${why}.`);
    process.exit(1);
  }
  console.log(`Signature valide pour la version ${version}.`);
}
