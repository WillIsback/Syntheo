import { MAX_COMPLETIONS } from "./completion";
// Consigne et entrée de la passe « mise au propre » (spec § 12, issue 971).
// Le code a construit le squelette du schéma depuis le croquis
// (`skeleton.ts`) ; le modèle ne renvoie que des compléments
// (`completion.ts`). La consigne ne dépend pas du croquis, et l'entrée met
// la note et la transcription avant le squelette : le début des requêtes
// d'une même séance est identique, le serveur le garde en cache.
import { DIAGRAM_ICONS, DIAGRAM_LIMITS as L } from "./diagram-schema";

export const TRANSCRIPT_EXCERPT_CHARS = 6000;
const NOTE_CHARS = 8000;

export const SKETCH_CLEANUP_INSTRUCTIONS = `You complete a diagram that Syntheo has already built from a hand-drawn meeting sketch. The skeleton (JSON, given last) lists every drawn box ("nodes"), frame ("groups"), arrow ("links"), arrow drawn towards nothing ("openArrows") and text written loose on the sketch ("looseTexts"). All of it is drawn by the user and kept as is: never repeat it. You only add what the meeting notes or the transcript say about it. Answer with one JSON object; every field may be left out.
- "type", always given: "processus" = ordered steps or actions; "organigramme" = people, roles and teams; "flux" = anything else (places, systems, actors exchanging something, circuits).
- "details": [{"id", "person", "sub", "icon", "weight"}] for a drawn node. "person" = the person in charge of it; "sub" = a short role, date, figure or fact. Only what the notes or the transcript say about that very element. "weight": "fort" for the single most important node, if any. "icon", only when obvious: ${DIAGRAM_ICONS.join(", ")}.
- "labels": [{"id", "label"}] only to fix an obvious spelling mistake in a drawn label (never add accents), or to name a node or group whose label is empty.
- "looseTexts": [{"id", "as", "of"}] for each loose text: "title" (the diagram title), "node" (a drawn element), "note" (a remark or question about node "of"), "detail" (a detail of node "of") or "ignore".
- "links": [{"from", "to", "label"}] a link between two existing ids that the meeting states and that is not drawn.
- "completions": at most ${MAX_COMPLETIONS} [{"from", "label", "what", "linkLabel"}], only when the drawing is unfinished: a new element that continues it where it stops, at the end of an open arrow or after the last step of a chain. "from" is one of "canFinishFrom", or a completion you add. "what": "step", "item", "person" or "figure". Never a new starting point, never a step between two drawn ones (put it in the "sub" of the step before), never a remark about the meeting itself (scheduling, "we'll talk about it again").
- New text is short, in the language of the meeting: label ${L.nodeLabel} characters, "sub" ${L.sub}, "person" ${L.person}, link label ${L.linkLabel}.`;

function cutAtWord(text: string, from: number, to: number): string {
  let start = Math.max(0, from);
  let end = Math.min(text.length, to);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < end) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > start) end = space;
  }
  return text.slice(start, end).trim();
}

/**
 * Extrait de la transcription autour du moment du dessin : `anchor` est la
 * longueur de la transcription quand le croquis a été terminé ; sans elle,
 * la fin de la transcription.
 */
export function transcriptExcerpt(
  transcript: string,
  anchor?: number,
  size = TRANSCRIPT_EXCERPT_CHARS,
): string {
  if (transcript.length <= size) return transcript.trim();
  const end =
    anchor === undefined
      ? transcript.length
      : Math.min(transcript.length, Math.max(anchor, 0) + Math.round(size / 6));
  return cutAtWord(transcript, end - size, end);
}

export function buildSketchCleanupPrompt(input: {
  skeleton: string;
  note: string;
  transcript: string;
  transcriptAnchor?: number;
}): string {
  const note = input.note.trim();
  const excerpt = transcriptExcerpt(input.transcript, input.transcriptAnchor);
  return [
    "Meeting notes:",
    note ? cutAtWord(note, 0, NOTE_CHARS) : "(none)",
    "",
    "Transcript excerpt:",
    excerpt || "(none)",
    "",
    "Sketch skeleton:",
    input.skeleton,
  ].join("\n");
}
