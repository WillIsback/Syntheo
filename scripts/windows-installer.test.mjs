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
