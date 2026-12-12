// Dépendances réelles de l'enregistrement d'un dessin : commandes fs-sync,
// catalogue des pièces jointes, adresse affichable. La liste des pièces
// jointes est invalidée pour que le résolveur connaisse la nouvelle image.
import { useQueryClient } from "@tanstack/react-query";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useMemo } from "react";

import { commands as fsSyncCommands } from "@syntheo/plugin-fs-sync";

import { readAttachmentBytes } from "./attachment-io";
import type { DrawingStoreDeps } from "./store";

import { catalogLocalNoteAttachment, sha256Hex } from "~/session/attachments";
import { sessionAttachmentPathsQueryKey } from "~/session/hooks/useAttachmentResolver";

/** Dépendances réelles, hors de React (synthèse, passe en tâche de fond). */
export function createDrawingStoreDeps(): DrawingStoreDeps {
  return {
    async save(session, data, filename) {
      const result = await fsSyncCommands.attachmentSave(
        session,
        Array.from(data),
        filename,
      );
      if (result.status === "error") throw new Error(result.error);
      return result.data;
    },
    read: readAttachmentBytes,
    async remove(session, attachmentId) {
      await fsSyncCommands.attachmentRemove(session, attachmentId);
    },
    catalog: catalogLocalNoteAttachment,
    toSrc: (path) => convertFileSrc(path),
    uuid: () => crypto.randomUUID(),
    sha256: sha256Hex,
  };
}

export function useDrawingStore(sessionId: string): {
  deps: DrawingStoreDeps;
  refresh: () => void;
} {
  const queryClient = useQueryClient();
  return useMemo(
    () => ({
      deps: createDrawingStoreDeps(),
      refresh: () =>
        void queryClient.invalidateQueries({
          queryKey: sessionAttachmentPathsQueryKey(sessionId),
        }),
    }),
    [queryClient, sessionId],
  );
}
