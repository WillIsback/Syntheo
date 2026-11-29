import {
  hasNoteOnlyNode,
  isGeneratedImageSrc,
  json2md,
  type JSONContent,
  md2json,
} from "@syntheo/editor/markdown";

import type { VaultWriteMode } from "./steps";

import { liveQueryClient } from "~/db";
import { loadSessionContentSnapshot } from "~/session/content-queries";
import { createNamedFolder } from "~/session/folder-catalog";
import { normalizeFolderPath } from "~/session/folders";
import { createSession } from "~/session/queries/creation";
import { loadFolderPaths } from "~/session/queries/folders";
import { updateSession } from "~/session/queries/sessions";

// Étape « Écrire dans le coffre » : crée une note du coffre, ou complète la
// note du même titre dans le dossier choisi. Passe par les mêmes fonctions
// que l'interface (création de note, dossiers), donc par la même base locale.

export type VaultWriteRequest = {
  folder: string;
  title: string;
  content: string;
  mode: VaultWriteMode;
};

export type VaultWriteResult = { sessionId: string; created: boolean };

/** « Tâches / 2026-11 » → « Tâches/2026-11 » ; `null` si le chemin est invalide. */
function normalizeVaultFolder(folder: string): string | null {
  const segments = folder.split(/[\\/]/).map((segment) => segment.trim());
  while (segments.length > 0 && !segments[0]) {
    segments.shift();
  }
  while (segments.length > 0 && !segments[segments.length - 1]) {
    segments.pop();
  }
  return normalizeFolderPath(segments.join("/"));
}

export async function writeVaultNote(
  request: VaultWriteRequest,
): Promise<VaultWriteResult> {
  const folder = normalizeVaultFolder(request.folder);
  if (folder === null) {
    throw new Error(`invalid vault folder: ${request.folder}`);
  }
  if (folder && !(await loadFolderPaths()).includes(folder)) {
    await createNamedFolder(folder);
  }

  if (request.mode === "append") {
    const existing = await findNoteByTitle(folder, request.title);
    if (existing) {
      const snapshot = await loadSessionContentSnapshot(existing, {
        includeTranscriptWords: false,
      });
      await updateSession(existing, {
        raw_md: JSON.stringify(appendedDocument(snapshot, request.content)),
      });
      return { sessionId: existing, created: false };
    }
  }

  const sessionId = await createSession(request.title, undefined, {
    folder_id: folder,
    raw_md: JSON.stringify(
      md2json(request.content, { stripRemoteImages: true }),
    ),
  });
  return { sessionId, created: true };
}

type JsonDoc = { type?: unknown; content?: unknown };

// Corps ProseMirror de la note existante, ou `null` (format Markdown hérité,
// JSON illisible, autre forme qu'un document).
function existingDocument(snapshot: {
  rawContent: string;
  rawContentFormat: string;
}): { type: "doc"; content: JSONContent[] } | null {
  if (!snapshot.rawContent || snapshot.rawContentFormat === "markdown") {
    return null;
  }
  try {
    const doc = JSON.parse(snapshot.rawContent) as JsonDoc;
    return doc?.type === "doc" && Array.isArray(doc.content)
      ? { type: "doc", content: doc.content as JSONContent[] }
      : null;
  } catch {
    return null;
  }
}

/**
 * Note existante suivie du contenu ajouté. Seul le contenu ajouté perd ses
 * images distantes : la note existante reste telle quelle (issue 642).
 *
 * Une note qui porte une image, une pastille d'application ou un lien de note
 * garde ses blocs, sans passer par le Markdown : json2md n'écrit pas
 * l'identifiant d'une image jointe (issue 800) et ne rendait pas ces nœuds
 * (issue 839). L'ajout y est le document déjà filtré. Toute autre note (sans
 * ces nœuds, Markdown hérité, JSON illisible) est fusionnée en Markdown, comme
 * avant : une liste continuée reste une seule liste. La fusion n'est gardée
 * que si sa relecture, faite sans filtre, n'a pas fabriqué d'image distante
 * (barres obliques réécrites par json2md, issue 838) ; sinon les blocs déjà
 * lus sont accolés.
 */
function appendedDocument(
  snapshot: {
    rawContent: string;
    rawContentFormat: string;
    rawMarkdown: string;
  } | null,
  content: string,
): JSONContent {
  const addedDoc = md2json(content, { stripRemoteImages: true });
  const added = json2md(addedDoc).trim();
  const doc = snapshot ? existingDocument(snapshot) : null;
  if (doc?.content.some(keepsBlocks)) {
    return added ? appendBlocks(doc.content, addedDoc) : doc;
  }
  const before = snapshot?.rawMarkdown.trim() ?? "";
  // Note de l'éditeur non vide rendue en Markdown vide (json2md a levé sur un
  // nœud inconnu, issue 839) : la fusion la remplacerait par l'ajout seul.
  if (doc && !before && withoutTrailingEmptyParagraphs(doc.content).length) {
    return added ? appendBlocks(doc.content, addedDoc) : doc;
  }
  const merged = md2json([before, added].filter(Boolean).join("\n\n"));
  // Lecture fidèle de la note existante : son JSON, ou son Markdown hérité.
  const existing = doc ?? md2json(before);
  if (sameRemoteImages(merged, existing)) return merged;
  return added ? appendBlocks(existing.content ?? [], addedDoc) : existing;
}

function appendBlocks(
  existing: JSONContent[],
  addedDoc: JSONContent,
): JSONContent {
  const content = [
    ...withoutTrailingEmptyParagraphs(existing),
    ...withoutEdgeEmptyParagraphs(addedDoc.content ?? []),
  ];
  return {
    type: "doc",
    content: content.length > 0 ? content : [{ type: "paragraph" }],
  };
}

function keepsBlocks(node: JSONContent): boolean {
  return (
    node.type === "image" ||
    hasNoteOnlyNode(node) ||
    (node.content ?? []).some(keepsBlocks)
  );
}

// Adresses d'image d'un document, sauf `data:image` (images générées). Une
// adresse `attachment://` est comptée : le filtre de première lecture la
// retire de l'ajout, la relecture d'une entrée échappée pouvait la recréer
// (issue 838). L'ajout, déjà filtré, n'en porte aucune : la fusion doit avoir
// exactement celles de la note existante.
function sameRemoteImages(merged: JSONContent, existing: JSONContent): boolean {
  const a = remoteImageSrcs(merged).sort();
  const b = remoteImageSrcs(existing).sort();
  return a.length === b.length && a.every((src, index) => src === b[index]);
}

function remoteImageSrcs(node: JSONContent): string[] {
  const own =
    node.type === "image" &&
    typeof node.attrs?.src === "string" &&
    !isGeneratedImageSrc(node.attrs.src)
      ? [node.attrs.src]
      : [];
  return [...own, ...(node.content ?? []).flatMap(remoteImageSrcs)];
}

// Paragraphes vides de fin de note retirés avant l'ajout, comme le trim() de
// la fusion en Markdown.
function withoutTrailingEmptyParagraphs(nodes: JSONContent[]): JSONContent[] {
  let end = nodes.length;
  while (end > 0 && isEmptyParagraph(nodes[end - 1])) {
    end -= 1;
  }
  return nodes.slice(0, end);
}

// Paragraphes vides de tête et de fin de l'ajout retirés, comme le trim() du
// Markdown ajouté avant la fusion.
function withoutEdgeEmptyParagraphs(nodes: JSONContent[]): JSONContent[] {
  let start = 0;
  while (start < nodes.length && isEmptyParagraph(nodes[start])) {
    start += 1;
  }
  return withoutTrailingEmptyParagraphs(nodes.slice(start));
}

// Paragraphe sans texte visible : espaces (insécables compris) et sauts de
// ligne seulement.
function isEmptyParagraph(node: JSONContent | undefined): boolean {
  return (
    node?.type === "paragraph" &&
    (node.content ?? []).every(
      (child) =>
        child.type === "hardBreak" ||
        (child.type === "text" && !child.text?.trim()),
    )
  );
}

async function findNoteByTitle(
  folder: string,
  title: string,
): Promise<string | null> {
  const rows = await liveQueryClient.execute<{ id: string }>(
    `
      SELECT id
      FROM sessions
      WHERE deleted_at IS NULL AND folder_path = ? AND title = ?
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [folder, title],
  );
  return rows[0]?.id ?? null;
}
