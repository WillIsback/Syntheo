import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Story 10 (annexe B de la spec 0.9.0) : les messages que voit un agent qui
// n'est pas informaticien ne parlent ni de réseau privé, ni d'infrastructure,
// ni de protocole. Le test relit le catalogue français.

const FILES = [
  "src/settings/ai/shared/cleartext-warning.tsx",
  "src/settings/ai/shared/cleartext-confirmations.ts",
  "src/settings/ai/shared/provider-credential-error.ts",
  "src/settings/ai/shared/server-card.tsx",
  "src/stt/useStartListening.ts",
  "src/session/components/note-input/enhanced/config-error.tsx",
  "src/stt/useRunBatch.ts",
];

const JARGON =
  /Tailscale|VPN|endpoint|infrastructure|fournisseur|modèle de langage|\bAPI\b|NeMo|\bHTTP\b/;

// msgstr des blocs du catalogue dont une référence `#:` cite un des fichiers.
function msgstrsReferencedBy(po: string, files: string[]): string[] {
  return po
    .split(/\n\n+/)
    .filter((block) =>
      block
        .split("\n")
        .filter((line) => line.startsWith("#:"))
        .some((line) => files.some((file) => line.includes(file))),
    )
    .map((block) => {
      const start = block.indexOf("msgstr ");
      return block
        .slice(start)
        .split("\n")
        .map((line) => line.replace(/^msgstr /, "").replace(/^"|"$/g, ""))
        .join("");
    });
}

test("aucun jargon dans les textes de l'annexe B", () => {
  const po = readFileSync(
    join(__dirname, "../../../i18n/locales/fr/messages.po"),
    "utf8",
  );
  const texts = msgstrsReferencedBy(po, FILES);
  expect(texts.length).toBeGreaterThan(20);
  expect(texts.filter((text) => JARGON.test(text))).toEqual([]);
});
