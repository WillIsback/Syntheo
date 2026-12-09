import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// 0.9.0 (issue 891) : la synthèse et le chat passent par tauri-plugin-http,
// qui doit faire confiance au magasin de certificats du poste en plus des
// autorités publiques (proxy d'entreprise qui inspecte le TLS).

test("tauri-plugin-http trusts the system certificate store", () => {
  const toml = readFileSync("Cargo.toml", "utf8");
  assert.match(toml, /^tauri-plugin-http = \{[^}]*"rustls-tls-native-roots"/m);
  const lock = readFileSync("Cargo.lock", "utf8");
  const reqwest012 = lock
    .split("[[package]]")
    .find((b) => /name = "reqwest"\nversion = "0\.12\./.test(b));
  assert.ok(reqwest012, "reqwest 0.12 (tauri-plugin-http) présent");
  assert.match(reqwest012, /"rustls-native-certs/);
});
