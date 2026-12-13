import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";

import {
  TRANSCRIPT_METADATA_COLUMNS,
  TRANSCRIPT_METADATA_WITH_PENDING_COLUMNS,
} from "./queries-rows";

// Issue 975 : supprimer le seul segment d'une transcription vide le texte de
// ses mots sans retirer les mots. Une transcription dont aucun mot n'a de
// texte est vide : `has_words` vaut 0 et la marge montre l'écran vide.

const { DatabaseSync } = createRequire(import.meta.url)(
  "node:sqlite",
) as typeof import("node:sqlite");

let database: import("node:sqlite").DatabaseSync;

const word = (id: string, text: string) => ({
  id,
  text,
  start_ms: 0,
  end_ms: 100,
  channel: 0,
});

function hasWords(columns: string, wordsJson: string): number {
  database.prepare("DELETE FROM transcripts").run();
  database
    .prepare(
      "INSERT INTO transcripts (id, session_id, started_at_ms, ended_at_ms, words_json) VALUES ('t1', 's1', 1, 2, ?)",
    )
    .run(wordsJson);
  const row = database
    .prepare(`SELECT ${columns} FROM transcripts AS transcript`)
    .get() as { has_words: number };
  return row.has_words;
}

describe.each([
  ["sans journal", TRANSCRIPT_METADATA_COLUMNS],
  ["avec journal", TRANSCRIPT_METADATA_WITH_PENDING_COLUMNS],
])("has_words (%s)", (_label, columns) => {
  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    database.exec(`
      CREATE TABLE transcripts (
        id TEXT, session_id TEXT, started_at_ms INTEGER,
        ended_at_ms INTEGER, words_json TEXT
      );
      CREATE TABLE transcript_live_deltas (
        transcript_id TEXT, delta_json TEXT
      );
    `);
  });

  it("vaut 1 quand un mot a du texte", () => {
    expect(
      hasWords(
        columns,
        JSON.stringify([word("w1", ""), word("w2", "Bonjour")]),
      ),
    ).toBe(1);
  });

  it("vaut 0 quand aucun mot n'a de texte", () => {
    expect(
      hasWords(columns, JSON.stringify([word("w1", ""), word("w2", "  ")])),
    ).toBe(0);
  });

  it.each(["", "[]", "{}", "null", "pas du JSON"])(
    "vaut 0 pour « %s »",
    (wordsJson) => {
      expect(hasWords(columns, wordsJson)).toBe(0);
    },
  );
});
