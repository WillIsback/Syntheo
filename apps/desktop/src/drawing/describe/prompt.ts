// Consigne et entrée de la passe « mise au propre » (spec § 4.2), d'après la
// consigne testée à la sonde (§ 7). Le modèle reçoit la description en texte
// du croquis, la note et un extrait de la transcription ; il ne renvoie que
// la couche 1 (aucune coordonnée, couleur, SVG ni Markdown).
import { DIAGRAM_ICONS, DIAGRAM_LIMITS as L } from "./diagram-schema";

export const TRANSCRIPT_EXCERPT_CHARS = 6000;
const NOTE_CHARS = 8000;

export const SKETCH_CLEANUP_INSTRUCTIONS = `You turn a hand-drawn meeting sketch into a clean diagram description for the meeting summary. Syntheo lays it out and draws it; you never give coordinates, colours, SVG or Markdown.
Rules:
- Reproduce every box, ellipse, arrow and label of the sketch. Keep the user's words as written; fix only an obvious spelling mistake, never add accents to a word.
- Complete only what is drawn, with facts stated in the notes or the transcript excerpt: a detail, figure, date or person in charge of a drawn element (in "sub" or "person"), only when the notes or the transcript say it about that very element, or a missing link between two drawn elements. Leave out any fact that is about nothing drawn. Never add a node: every node is a drawn shape or a text written on the sketch, with "source": "croquis". A link you add between drawn elements has "source": "ajout". Never invent anything that is neither drawn nor said. Remarks about the meeting itself (scheduling, "we'll talk about it again") are not part of the diagram.
- A short question or warning written on the sketch becomes a node with "kind": "note", linked to what it is about.
- Use "groups" for a box drawn around other boxes, and "group" on the nodes inside it. A link may go to a group id. At most one node has "weight": "fort", or none.
- Ids are short lowercase slugs. Every link refers to existing node or group ids. Labels are short, in the language of the sketch.
- "type": processus = ordered steps; organigramme = people and teams; flux = anything else (systems, circuits).
- "direction": "droite" for a left-to-right reading, "bas" for top to bottom.
- "title" is the diagram title written on the sketch, if any, else empty; never make it a node.
- Put the person in charge in "person", a role, date or detail in "sub"; keep "label" to the main words.
- "icon", only when obvious, is one of: ${DIAGRAM_ICONS.join(", ")}.
- Limits: ${L.nodes} nodes, ${L.links} links, ${L.groups} groups; node label ${L.nodeLabel} characters, "sub" ${L.sub}, "person" ${L.person}, link label ${L.linkLabel}.`;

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
  sketchLines: string[];
  note: string;
  transcript: string;
  transcriptAnchor?: number;
}): string {
  const note = input.note.trim();
  const excerpt = transcriptExcerpt(input.transcript, input.transcriptAnchor);
  return [
    "Sketch, drawn elements:",
    ...input.sketchLines.map((line) => `- ${line}`),
    "",
    "Meeting notes:",
    note ? cutAtWord(note, 0, NOTE_CHARS) : "(none)",
    "",
    "Transcript excerpt:",
    excerpt || "(none)",
  ].join("\n");
}
