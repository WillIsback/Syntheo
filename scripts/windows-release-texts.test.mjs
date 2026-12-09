import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// 0.9.0 : l'installeur Windows est signé, et la note de version commence par
// la consigne d'installation Windows.

test("install.ps1 no longer says the installer is unsigned", () => {
  const ps = readFileSync("scripts/install.ps1", "utf8");
  assert.doesNotMatch(ps, /non signé|pas encore signé|unsigned/i);
  assert.match(ps, /signé \(éditeur : William Derue\)/);
});

test("release body starts with the Windows instructions", () => {
  const header = readFileSync(".github/release-windows.md", "utf8");
  for (const s of [
    "Syntheo-windows-x64-setup.exe",
    "(recommandé)",
    "services informatiques",
    "winver",
    "Windows a protégé votre ordinateur",
    "Informations complémentaires",
    "Exécuter quand même",
    "William Derue",
    "https://docs.syntheo.studio/fr/desktop-installation",
  ]) {
    assert.ok(header.includes(s), s);
  }
  const yml = readFileSync(".github/workflows/release.yml", "utf8");
  const step = yml.slice(
    yml.indexOf("- name: Générer le CHANGELOG"),
    yml.indexOf("- name: Créer le tag"),
  );
  const at = step.indexOf("cat .github/release-windows.md");
  assert.ok(at > 0);
  assert.ok(at < step.indexOf("cat notes.md"));
  // La commande (`git log "…`), pas le commentaire qui la cite plus haut.
  assert.ok(at < step.indexOf('git log "'));
  assert.ok(
    !yml
      .slice(0, yml.indexOf("- name: Générer le CHANGELOG"))
      .includes("release-windows.md"),
  );
});
