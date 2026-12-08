import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// 0.9.0 : installeur Windows en français, et case « Supprimer les données »
// du désinstalleur qui retire aussi la base et les clés d'API.

test("release installer speaks French first and loads the Syntheo hooks", () => {
  const rel = JSON.parse(
    readFileSync("apps/desktop/src-tauri/tauri.conf.syntheo.json", "utf8"),
  );
  assert.deepEqual(rel.bundle.windows.nsis.languages, ["French", "English"]);
  assert.equal(rel.bundle.windows.nsis.installerHooks, "./windows/hooks.nsh");
  assert.ok(existsSync("apps/desktop/src-tauri/windows/hooks.nsh"));
  const dev = JSON.parse(
    readFileSync("apps/desktop/src-tauri/tauri.conf.json", "utf8"),
  );
  assert.equal(dev.bundle.windows?.nsis, undefined);
});

test("uninstall hook purges only when the box is ticked outside an update", () => {
  const nsh = readFileSync("apps/desktop/src-tauri/windows/hooks.nsh", "utf8");
  assert.match(nsh, /!macro NSIS_HOOK_POSTUNINSTALL[\s\S]*!macroend/);
  const block = nsh.match(
    /\$\{If\} \$DeleteAppDataCheckboxState = 1\s*\n\s*\$\{AndIf\} \$UpdateMode <> 1([\s\S]*?)\$\{EndIf\}/,
  );
  assert.ok(block, "condition case cochée ET hors mise à jour");
  const folder = readFileSync("crates/brand/src/lib.rs", "utf8").match(
    /APP_DATA_FOLDER: &str = "([^"]+)"/,
  )[1];
  assert.equal(folder, "syntheo");
  assert.ok(block[1].includes(`RMDir /r "$APPDATA\\${folder}"`));
  assert.ok(block[1].includes("${BUNDLEID}.secure-store"));
  assert.ok(block[1].includes("cmdkey /list"));
  assert.equal(
    (nsh.match(/RMDir/g) ?? []).length,
    1,
    "aucune suppression hors du bloc conditionné",
  );
  assert.ok(
    readFileSync("plugins/store2/src/commands.rs", "utf8").includes(
      "secure-store",
    ),
  );
});

// QA 0.9.0-1 (issue 898) : le fichier français de Tauri affichait « La
// version ancien de Syntheo est installée » et « Déja installé. ». Fichier
// de langue à nous, mêmes messages que l'anglais de Tauri 2.12.
const TAURI_NSIS_MESSAGES = [
  "addOrReinstall",
  "alreadyInstalled",
  "alreadyInstalledLong",
  "appRunning",
  "noPermissionToCloseApp",
  "appRunningOkKill",
  "chooseMaintenanceOption",
  "chooseHowToInstall",
  "createDesktop",
  "dontUninstall",
  "dontUninstallDowngrade",
  "failedToKillApp",
  "installingWebview2",
  "newerVersionInstalled",
  "older",
  "olderOrUnknownVersionInstalled",
  "silentDowngrades",
  "unableToUninstall",
  "uninstallApp",
  "uninstallBeforeInstalling",
  "unknown",
  "webview2AbortError",
  "webview2DownloadError",
  "webview2DownloadSuccess",
  "webview2Downloading",
  "webview2InstallError",
  "webview2InstallSuccess",
  "deleteAppData",
];

test("French installer messages come from our own language file", () => {
  const rel = JSON.parse(
    readFileSync("apps/desktop/src-tauri/tauri.conf.syntheo.json", "utf8"),
  );
  assert.deepEqual(rel.bundle.windows.nsis.customLanguageFiles, {
    French: "./windows/nsis/French.nsh",
  });
  const bytes = readFileSync("apps/desktop/src-tauri/windows/nsis/French.nsh");
  // Tauri ajoute lui-même le BOM UTF-8 : un second casserait la 1re ligne.
  assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const nsh = bytes.toString("utf8");
  const strings = new Map(
    [...nsh.matchAll(/^LangString (\w+) \$\{LANG_FRENCH\} "(.*)"$/gm)].map(
      (m) => [m[1], m[2]],
    ),
  );
  assert.deepEqual([...strings.keys()].sort(), [...TAURI_NSIS_MESSAGES].sort());
  const all = [...strings.values()].join("\n");
  assert.doesNotMatch(all, /[Dd]éja/);
  assert.doesNotMatch(all, /continer|éxécuter/);
  // Pas de gabarit : le fichier n'est pas rendu par Tauri.
  assert.doesNotMatch(all, /\{\{/);
  // « $R4 » vaut « older » ou « unknown » : la phrase s'accorde avec les deux.
  const sentence = strings.get("olderOrUnknownVersionInstalled");
  for (const word of [strings.get("older"), strings.get("unknown")]) {
    assert.match(
      sentence.replace("$R4", word),
      /^Une version (plus ancienne|inconnue) de \$\{PRODUCTNAME\} est installée/,
    );
  }
  assert.equal(strings.get("alreadyInstalled"), "Déjà installé");
  // Espace insécable avant « ! » et « : ».
  assert.doesNotMatch(all, / [!:]/);
});
