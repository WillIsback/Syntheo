import { json2md, type JSONContent, md2json } from "@syntheo/editor/markdown";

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
        raw_md: JSON.stringify(
          appendedDocument(snapshot, request.content) ?? md2json(""),
        ),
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
 * images distantes : la note existante reste telle quelle (issue 642). Ses
 * blocs sont repris du document, sans passer par le Markdown : json2md
 * n'écrit pas l'identifiant d'une image jointe, qui redevenait sinon une
 * image sans source (issue 800). Une note en Markdown hérité est fusionnée
 * en Markdown, comme avant.
 */
function appendedDocument(
  snapshot: {
    rawContent: string;
    rawContentFormat: string;
    rawMarkdown: string;
  } | null,
  content: string,
): JSONContent | null {
  const addedDoc = md2json(content, { stripRemoteImages: true });
  const added = json2md(addedDoc).trim();
  const before = snapshot?.rawMarkdown.trim() ?? "";
  const doc = snapshot ? existingDocument(snapshot) : null;
  if (!doc) {
    const merged = [before, added].filter(Boolean).join("\n\n");
    return md2json(merged);
  }
  if (!before && doc.content.every((node) => !hasImage(node))) {
    return added ? md2json(added) : null;
  }
  if (!added) return doc;
  return {
    type: "doc",
    content: [...doc.content, ...(md2json(added).content ?? [])],
  };
}

function hasImage(node: JSONContent): boolean {
  return node.type === "image" || (node.content ?? []).some(hasImage);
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
