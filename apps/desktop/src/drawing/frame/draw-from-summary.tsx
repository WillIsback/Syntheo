// Dessiner depuis une synthèse déjà générée (retour de l'alpha 0.10.0-1,
// issue 756) : dans la synthèse, « / Dessin » et Ctrl Maj D demandent le
// dessin dans « Mes notes » (voir notes-drawing-request.ts). Le croquis reste
// dans les notes, et « Régénérer » refait la synthèse avec lui.
import { useCallback } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import type { ExtraSlashCommand } from "@syntheo/editor/widgets";

import { drawingTargetFor } from "./drawing-targets";
import { useDrawingSlashCommands } from "./note-drawing";
import { requestDrawingInNotes } from "./notes-drawing-request";

import { getShortcut } from "~/shared/shortcuts";

const NO_COMMANDS: readonly ExtraSlashCommand[] = [];

/**
 * Entrées du Dessin dans l'éditeur de la synthèse. `enabled` faux (aperçu
 * d'une version) : ni entrée ni raccourci.
 */
export function useDrawFromSummary(
  sessionId: string,
  enabled: boolean,
): readonly ExtraSlashCommand[] {
  const request = useCallback(
    () => void requestDrawingInNotes(sessionId),
    [sessionId],
  );
  const commands = useDrawingSlashCommands(request);

  useHotkeys(
    getShortcut("openDrawing").hotkeys ?? "",
    () => {
      // Notes affichées sous la synthèse : leur éditeur répond déjà.
      if (!drawingTargetFor(sessionId)) request();
    },
    {
      enabled,
      preventDefault: true,
      enableOnContentEditable: true,
      enableOnFormTags: false,
    },
    [request, sessionId],
  );

  return enabled ? commands : NO_COMMANDS;
}
