// « Illustrer » (spec § 11.3) : l'illustration va à la fin de la synthèse.
// Éditeur ouvert : une transaction, que Ctrl Z annule. Fermé : une écriture
// conditionnée au corps lu, pour ne jamais écraser une modification.
import type { JSONContent } from "@syntheo/editor/markdown";

import { summaryViewOf } from "../summary/place-diagram";

import { applySessionContentCorrections } from "~/session/content-mutations";
import { loadSessionContentSnapshot } from "~/session/content-queries";

/** `true` si les blocs ont été ajoutés. */
export async function appendToSummary(input: {
  sessionId: string;
  enhancedNoteId: string;
  blocks: JSONContent[];
}): Promise<boolean> {
  if (!input.blocks.length) return false;
  const view = summaryViewOf(input.enhancedNoteId);
  if (view) {
    const { state } = view;
    const nodes = input.blocks.map((block) => state.schema.nodeFromJSON(block));
    view.dispatch(state.tr.insert(state.doc.content.size, nodes));
    return true;
  }

  const snapshot = await loadSessionContentSnapshot(input.sessionId);
  const note = snapshot?.enhancedNotes.find(
    (candidate) => candidate.id === input.enhancedNoteId,
  );
  if (!note || note.contentFormat === "markdown") return false;
  let doc: JSONContent;
  try {
    doc = JSON.parse(note.content) as JSONContent;
  } catch {
    return false;
  }
  await applySessionContentCorrections({
    sessionId: input.sessionId,
    summaries: [
      {
        id: note.id,
        currentContent: note.content,
        currentContentFormat: note.contentFormat,
        nextContent: JSON.stringify({
          ...doc,
          content: [...(doc.content ?? []), ...input.blocks],
        }),
      },
    ],
    transcripts: [],
  });
  return true;
}
