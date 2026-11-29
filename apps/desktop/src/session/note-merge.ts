import { type JSONContent, md2json } from "@syntheo/editor/markdown";

type NoteSnapshot = {
  rawContent: string;
  rawContentFormat: string;
  rawMarkdown: string;
};

// Notes de la cible suivies de celles de la source, au déplacement du contenu
// d'une réunion. Fusion en Markdown comme avant (une liste continuée reste une
// seule liste), sauf si l'une des notes porte une pastille d'application ou un
// lien de note : json2md les aplatit en texte (issue 839), leurs attributs
// seraient perdus. Les blocs des deux notes sont alors accolés.
export function mergeNotes(target: NoteSnapshot, source: NoteSnapshot): string {
  const targetDoc = editorDocument(target);
  const sourceDoc = editorDocument(source);
  if (!hasNoteOnlyNode(targetDoc) && !hasNoteOnlyNode(sourceDoc)) {
    return JSON.stringify(
      md2json(
        [target.rawMarkdown.trim(), source.rawMarkdown.trim()].join("\n\n"),
      ),
    );
  }
  const content = [
    ...trimEmptyParagraphs(
      (targetDoc ?? md2json(target.rawMarkdown)).content ?? [],
    ),
    ...trimEmptyParagraphs(
      (sourceDoc ?? md2json(source.rawMarkdown)).content ?? [],
    ),
  ];
  return JSON.stringify({
    type: "doc",
    content: content.length > 0 ? content : [{ type: "paragraph" }],
  });
}

// Document de l'éditeur, ou null pour une note Markdown héritée ou illisible.
function editorDocument(note: NoteSnapshot): JSONContent | null {
  if (note.rawContentFormat !== "prosemirror_json" || !note.rawContent) {
    return null;
  }
  try {
    const doc = JSON.parse(note.rawContent) as JSONContent;
    return doc?.type === "doc" && Array.isArray(doc.content) ? doc : null;
  } catch {
    return null;
  }
}

function hasNoteOnlyNode(node: JSONContent | null | undefined): boolean {
  if (!node) return false;
  return (
    node.type === "appLink" ||
    node.type === "session" ||
    (node.content ?? []).some(hasNoteOnlyNode)
  );
}

function isEmptyParagraph(node: JSONContent): boolean {
  return node.type === "paragraph" && !(node.content ?? []).length;
}

// Paragraphes vides de début et de fin retirés, comme le trim() de la fusion
// en Markdown.
function trimEmptyParagraphs(content: JSONContent[]): JSONContent[] {
  let start = 0;
  let end = content.length;
  while (start < end && isEmptyParagraph(content[start])) start++;
  while (end > start && isEmptyParagraph(content[end - 1])) end--;
  return content.slice(start, end);
}
