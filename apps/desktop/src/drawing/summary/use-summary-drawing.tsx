import { useLingui } from "@lingui/react/macro";
import type { EditorView } from "prosemirror-view";
import { useCallback, useMemo } from "react";

// Branchement du mode Dessin dans la synthèse (issues 757 et 758) : croquis
// et schémas dessinés en direct, pied de figure, et inscription de l'éditeur
// ouvert pour que la passe y pose son schéma par une transaction.
import type { DrawingEditing } from "@syntheo/editor/node-views";

import { createLiveSketch } from "../frame/live-sketch";
import { loadDrawingScene } from "../frame/store";
import { createDrawingStoreDeps } from "../frame/use-drawing-store";
import { createDrawingImageActions } from "../image/image-actions";
import { loadDiagramFile } from "./diagram-file";
import type { FigureContext } from "./figure-actions";
import { diagramLabels } from "./labels";
import { createLiveDiagram } from "./live-diagram";
import { loadMeetingContext, loadSummaryMarkdown } from "./meeting-context";
import { registerSummaryView, unregisterSummaryView } from "./place-diagram";
import { createSummaryFigure } from "./summary-figure";

import { getStoredSettingValues } from "~/settings/queries";

export function useSummaryDrawing(sessionId: string, enhancedNoteId: string) {
  // Le schéma enregistré porte son adresse (`src`) : pas besoin de
  // rafraîchir la liste des pièces jointes.
  const { t } = useLingui();
  const deps = useMemo(() => createDrawingStoreDeps(), []);
  const editing = useMemo<DrawingEditing>(() => {
    const context: FigureContext = {
      deps,
      sessionId,
      labels: diagramLabels,
      meeting: () => loadMeetingContext(sessionId),
      summary: () => loadSummaryMarkdown(sessionId, enhancedNoteId),
      preferences: async () => {
        const { values } = await getStoredSettingValues();
        return {
          style: values.diagram_style,
          tableauFont: values.diagram_tableau_font,
        };
      },
    };
    const loadFile = (sceneId: string) =>
      loadDiagramFile(deps, sessionId, sceneId);
    return {
      caption: "",
      Live: createLiveSketch((sceneId) =>
        loadDrawingScene(deps, sessionId, sceneId),
      ),
      Diagram: createLiveDiagram(loadFile),
      Footer: createSummaryFigure(context, loadFile),
      Actions: createDrawingImageActions(sessionId),
      labels: {
        resizeLeft: t`Resize image from left`,
        resizeRight: t`Resize image from right`,
      },
    };
  }, [deps, sessionId, enhancedNoteId, t]);

  const onViewReady = useCallback(
    (view: EditorView) => registerSummaryView(enhancedNoteId, view),
    [enhancedNoteId],
  );
  const onViewDisposed = useCallback(
    (view: EditorView) => unregisterSummaryView(enhancedNoteId, view),
    [enhancedNoteId],
  );
  return { editing, onViewReady, onViewDisposed };
}
