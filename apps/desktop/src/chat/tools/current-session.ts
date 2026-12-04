import { FolderImageStore } from "./folder-image-store";
import type { ToolDependencies } from "./types";

export type ChatToolContext = {
  currentSessionId: string | undefined;
  mentionedFolderPaths: string[];
  // Magasin des images du dossier lues pendant le tour (issue 806) : le
  // transport du chat en fournit un à chaque tour ; absent hors du chat.
  folderImages?: FolderImageStore;
};

function isChatToolContext(value: unknown): value is ChatToolContext {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const sessionOk =
    record.currentSessionId === undefined ||
    typeof record.currentSessionId === "string";
  const folders = record.mentionedFolderPaths;
  const foldersOk =
    folders === undefined ||
    (Array.isArray(folders) &&
      folders.every((path) => typeof path === "string"));
  return sessionOk && foldersOk;
}

function mentionedFolderPaths(context: ChatToolContext): string[] {
  return Array.isArray(context.mentionedFolderPaths)
    ? context.mentionedFolderPaths
    : [];
}

// Contexte fourni par le transport du chat via `toolsContext` (AI SDK 7) ;
// `toolCallId` est passé par le SDK à chaque appel d'outil.
export type ToolCallOptions = { context?: unknown; toolCallId?: string };

// Magasin d'images du tour et identifiant de l'appel, ou `null` si l'un des
// deux manque (outil appelé hors du transport du chat, ou sans magasin).
export function resolveFolderImageTarget(
  options: ToolCallOptions | undefined,
): { store: FolderImageStore; toolCallId: string } | null {
  const context = options?.context;
  const toolCallId = options?.toolCallId;
  if (
    !isChatToolContext(context) ||
    !(context.folderImages instanceof FolderImageStore) ||
    typeof toolCallId !== "string" ||
    toolCallId.length === 0
  ) {
    return null;
  }
  return { store: context.folderImages, toolCallId };
}

// Defaults to the note attached to the triggering user message.
export function resolveCurrentSessionId(
  deps: Pick<ToolDependencies, "getSessionId">,
  options: ToolCallOptions | undefined,
): string | undefined {
  const context = options?.context;
  if (isChatToolContext(context)) {
    return context.currentSessionId;
  }
  return deps.getSessionId();
}

// Folders of the triggering user message scope folder-aware tools: the
// @-mentioned ones, else the folder page it was sent from (see the chat
// transport); the sidebar folder filter applies when it carries none.
export function resolveFolderPaths(
  deps: Pick<ToolDependencies, "getFolderFilter">,
  options: ToolCallOptions | undefined,
): string[] {
  const context = options?.context;
  if (isChatToolContext(context)) {
    const mentioned = mentionedFolderPaths(context);
    if (mentioned.length > 0) {
      return mentioned;
    }
  }
  const ambient = deps.getFolderFilter?.() ?? null;
  return ambient ? [ambient] : [];
}

// Compte-rendu affiché par le document vivant pour cette note, dans le même
// ordre que getLivingDocumentView (session/components/capsule/stage.ts) : la
// vue de l'onglet si elle désigne un compte-rendu existant, sinon le premier.
// La vue de l'onglet peut être vide, `raw` / `transcript` (ancienne vue) ou
// un id périmé (compte-rendu par défaut `summary:<session>` remplacé) :
// dans ces cas on suit ce que l'utilisateur voit, pas la vue brute.
// `undefined` quand la note n'est pas celle de l'onglet affiché.
export function resolveViewedSummaryId(
  deps: Pick<ToolDependencies, "getSessionId" | "getEnhancedNoteId">,
  sessionId: string,
  orderedSummaryIds: readonly string[],
): string | undefined {
  if (deps.getSessionId() !== sessionId) {
    return undefined;
  }
  const viewId = deps.getEnhancedNoteId();
  if (viewId && orderedSummaryIds.includes(viewId)) {
    return viewId;
  }
  return orderedSummaryIds[0];
}

export function resolveActiveEnhancedNoteId(
  deps: Pick<ToolDependencies, "getSessionId" | "getEnhancedNoteId">,
  sessionId: string,
): string | undefined {
  return deps.getSessionId() === sessionId
    ? deps.getEnhancedNoteId()
    : undefined;
}
