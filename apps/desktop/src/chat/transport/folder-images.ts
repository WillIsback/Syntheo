import type { FilePart, ModelMessage, TextPart, UserModelMessage } from "ai";

import type { FolderImageStore } from "../tools/folder-image-store";

// Images du dossier lues pendant le tour (issue 806) : elles partent au
// modèle en parties `file` du dernier message de l'utilisateur, celui du
// tour, que la fenêtre de messages garde toujours. Aucun message n'est
// inséré après le message de l'outil : les serveurs passent par
// createOpenAICompatible, sans fusion de rôles, et un gabarit à alternance
// stricte (`assistant` attendu après `tool`) refuserait tout le tour.

type UserContentPart = Exclude<UserModelMessage["content"], string>[number];

/** Identifiants des appels d'outil dont le résultat suit `fromIndex`. */
function toolCallIdsAfter(
  messages: readonly ModelMessage[],
  fromIndex: number,
): string[] {
  const ids: string[] = [];
  for (const message of messages.slice(fromIndex + 1)) {
    if (message.role !== "tool") continue;
    for (const part of message.content) {
      if (part.type === "tool-result" && !ids.includes(part.toolCallId)) {
        ids.push(part.toolCallId);
      }
    }
  }
  return ids;
}

/**
 * Joint au dernier message de l'utilisateur les images déposées dans le
 * magasin par les résultats d'outil qui le suivent, dans l'ordre de ces
 * résultats ; chaque image est précédée de son nom de fichier. Un contenu en
 * chaîne devient un tableau de parties. Fonction pure : renvoie le même
 * tableau quand rien n'est joint, sinon une copie (le message d'origine
 * n'est pas modifié, il resservira aux étapes suivantes du tour).
 */
export function attachFolderImages(
  messages: ModelMessage[],
  store: FolderImageStore | undefined,
): ModelMessage[] {
  if (!store || store.size === 0) return messages;
  const userIndex = messages.map((message) => message.role).lastIndexOf("user");
  if (userIndex < 0) return messages;

  const imageParts: UserContentPart[] = [];
  for (const toolCallId of toolCallIdsAfter(messages, userIndex)) {
    const image = store.get(toolCallId);
    if (!image) continue;
    const label: TextPart = {
      type: "text",
      text: `[Folder image: ${image.filename}]`,
    };
    // Même forme que les images de la synthèse (enhance-workflow.ts), seul
    // chemin vérifié par la détection « Le modèle lit les images ».
    const file: FilePart = {
      type: "file",
      data: image.base64,
      mediaType: image.mimeType,
    };
    imageParts.push(label, file);
  }
  if (imageParts.length === 0) return messages;

  const user = messages[userIndex] as UserModelMessage;
  const content: UserContentPart[] =
    typeof user.content === "string"
      ? [{ type: "text", text: user.content }]
      : [...user.content];
  const next = [...messages];
  next[userIndex] = { ...user, content: [...content, ...imageParts] };
  return next;
}
