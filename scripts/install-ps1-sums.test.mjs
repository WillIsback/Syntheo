import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Issue 901 : sous Windows PowerShell 5.1, `(Invoke-WebRequest …).Content`
// renvoie un tableau d'octets pour une réponse application/octet-stream ; le
// `-split` ne trouvait alors aucune ligne et la vérification SHA256 était
// sautée sans message. Le manifeste est maintenant écrit dans un fichier puis
// lu en UTF-8, quelle que soit la version de PowerShell.

const ps = readFileSync("scripts/install.ps1", "utf8");

test("install.ps1 reads the SHA256 manifest as UTF-8 text from a file", () => {
  assert.doesNotMatch(ps, /\$SumsUrl\)\.Content/);
  assert.match(ps, /-Uri \$SumsUrl -OutFile \$SumsFile/);
  assert.match(
    ps,
    /\[IO\.File\]::ReadAllText\(\$SumsFile, \[Text\.Encoding\]::UTF8\)/,
  );
});

test("install.ps1 accepts the installer name with or without ./ and *", () => {
  const fn = ps.slice(ps.indexOf("function Find-ExpectedSum"));
  assert.match(fn, /-split "\\r\?\\n"/);
  assert.match(fn, /TrimStart\('\*'\)/);
  assert.match(fn, /StartsWith\('\.\/'\)/);
});

test("install.ps1 stops when the manifest does not list the installer", () => {
  const block = ps.slice(ps.indexOf("$Expected = Find-ExpectedSum"));
  const missing = block.slice(block.indexOf("if (-not $Expected)"));
  assert.match(missing.slice(0, 400), /Remove-Item -Force \$Target/);
  assert.match(
    missing.slice(0, 400),
    /Die "le manifeste SHA256SUMS-windows ne mentionne pas \$Asset/,
  );
  assert.match(ps, /Write-Host "SHA256 vérifié\."/);
});

test("install.ps1 says when the manifest is missing", () => {
  assert.match(ps, /SHA256 non vérifié/);
});
