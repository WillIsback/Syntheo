import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

// Fichiers de code (hors tests) des zones de la 0.9.0 sous 500 lignes
// (story 11). Vitest s'exécute depuis apps/desktop.
const SRC = join(process.cwd(), "src");
const ZONES = ["settings/ai", "onboarding", "home", "stt"];
// Exception antérieure au lot, hors périmètre : 553 lignes sur 5becb0b8.
const KNOWN_LARGE = new Set(["stt/useUploadFile.ts"]);
const LIMIT = 500;

/** Nombre de lignes comme `wc -l`. */
function lineCount(path: string): number {
  return readFileSync(path, "utf8").split("\n").length - 1;
}

function codeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return codeFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|gen)\./.test(entry.name)
      ? [path]
      : [];
  });
}

it("lot_0_9_0_code_files_stay_under_500_lines", () => {
  const files = ZONES.flatMap((zone) => codeFiles(join(SRC, zone)));
  expect(files.length).toBeGreaterThan(50);
  const tooLong = files
    .map((path) => ({
      file: relative(SRC, path),
      lines: lineCount(path),
    }))
    .filter(({ file, lines }) => lines > LIMIT && !KNOWN_LARGE.has(file))
    .map(({ file, lines }) => `${file} : ${lines}`);
  expect(tooLong).toEqual([]);
});

it("lot_0_9_0_known_exception_still_needed", () => {
  // Une exception devenue inutile sort de la liste.
  for (const file of KNOWN_LARGE) {
    const lines = lineCount(join(SRC, file));
    expect(lines, file).toBeGreaterThan(LIMIT);
  }
});
