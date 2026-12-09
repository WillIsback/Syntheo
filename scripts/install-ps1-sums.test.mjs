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
  assert.match(ps, /Write-Host "SHA256 v\$\{eA\}rifi\$\{eA\}\."/);
});

test("install.ps1 says when the manifest is missing", () => {
  assert.match(ps, /SHA256 non v\$\{eA\}rifi\$\{eA\}/);
});

// Issue 907 : sans BOM, Windows PowerShell 5.1 lit un script lancé par
// `-File` en page 1252, et les accents des messages s'affichaient en
// mojibake (« vÃ©rifiÃ© »). Un BOM ne convient pas : `irm … | iex` le reçoit
// en tête de chaîne (U+FEFF) et échoue. Les lignes de code restent donc en
// ASCII, les accents écrits par leur code ; seuls les commentaires en ont.
for (const script of ["scripts/install.ps1", "scripts/uninstall.ps1"]) {
  const bytes = readFileSync(script);

  test(`${script} has no BOM, which irm | iex would choke on`, () => {
    assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  });

  test(`${script} keeps every code line ASCII`, () => {
    const offending = bytes
      .toString("utf8")
      .split("\n")
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => !line.trimStart().startsWith("#"))
      .filter(({ line }) => /[^\x00-\x7f]/.test(line));
    assert.deepEqual(offending, []);
  });
}
