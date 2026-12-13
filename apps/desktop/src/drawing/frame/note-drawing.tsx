// Branchement du mode Dessin dans la note brute (issues 755 et 756) : cadre
// de dessin, réédition par double clic, entrée « Dessin » du menu « / »,
// Ctrl Maj D, et inscription de l'éditeur pour le crayon de la capsule.
import { useLingui } from "@lingui/react/macro";
import type { EditorView } from "prosemirror-view";
import { type ReactNode, useCallback, useMemo } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { DrawingEditorContext } from "@syntheo/editor/node-views";
import {
  type ExtraSlashCommand,
  SlashCommandContext,
} from "@syntheo/editor/widgets";
import { PencilSimple } from "@syntheo/ui/components/icons";

import { createDrawingImageActions } from "../image/image-actions";
import {
  drawingTargetFor,
  registerDrawingTarget,
  unregisterDrawingTarget,
} from "./drawing-targets";
import { editDrawing, openDrawing } from "./frame-actions";
import { drawingFramePlugin } from "./frame-plugin";
import { DrawingHostContext } from "./frame-widget";
import { createLiveSketch } from "./live-sketch";
import { openPendingDrawing } from "./notes-drawing-request";
import { loadDrawingScene } from "./store";
import { useDrawingStore } from "./use-drawing-store";

import { useSlashCommandConfig } from "~/editor-bridge/slash-commands";
import { getShortcut } from "~/shared/shortcuts";

const openDrawingHere = (view: EditorView) => void openDrawing(view);

/** Entrée « Dessin » du menu « / » (issue 756), qui lance `run`. */
export function useDrawingSlashCommands(
  run: ExtraSlashCommand["run"],
): ExtraSlashCommand[] {
  const { t } = useLingui();
  return useMemo(
    () => [
      {
        id: "drawing",
        label: t`Drawing`,
        keywords: ["draw", "drawing", "sketch", "dessin", "croquis", "schéma"],
        icon: PencilSimple,
        badge: t`new`,
        run,
      },
    ],
    [run, t],
  );
}

/** Ouvre un dessin dans la note de la session ; `false` si aucune n'est prête. */
export function openDrawingInSession(sessionId: string): boolean {
  const view = drawingTargetFor(sessionId);
  if (!view || !openDrawing(view)) return false;
  return true;
}

export function useNoteDrawing(
  sessionId: string,
  onViewReady?: (view: EditorView) => void,
  onViewDisposed?: (view: EditorView) => void,
) {
  const { t } = useLingui();
  const { deps } = useDrawingStore(sessionId);
  const plugins = useMemo(() => [drawingFramePlugin()], []);
  const host = useMemo(() => ({ sessionId }), [sessionId]);
  const Live = useMemo(
    () =>
      createLiveSketch((sceneId) => loadDrawingScene(deps, sessionId, sceneId)),
    [deps, sessionId],
  );
  const Actions = useMemo(
    () => createDrawingImageActions(sessionId),
    [sessionId],
  );
  const editing = useMemo(
    () => ({
      Live,
      Actions,
      edit: (view: EditorView, request: { pos: number; sceneId: string }) =>
        void editDrawing(view, request, (sceneId) =>
          loadDrawingScene(deps, sessionId, sceneId),
        ),
      caption: t`Drawing · Syntheo will tidy it up in the summary`,
      labels: {
        resizeLeft: t`Resize image from left`,
        resizeRight: t`Resize image from right`,
      },
    }),
    [Actions, Live, deps, sessionId, t],
  );
  const extra = useDrawingSlashCommands(openDrawingHere);
  const slash = useSlashCommandConfig(extra);

  const handleViewReady = useCallback(
    (view: EditorView) => {
      registerDrawingTarget(sessionId, view);
      onViewReady?.(view);
      // Dessin demandé depuis la synthèse, avant le montage des notes.
      openPendingDrawing(sessionId, view);
    },
    [onViewReady, sessionId],
  );
  const handleViewDisposed = useCallback(
    (view: EditorView) => {
      unregisterDrawingTarget(sessionId, view);
      onViewDisposed?.(view);
    },
    [onViewDisposed, sessionId],
  );

  useHotkeys(
    getShortcut("openDrawing").hotkeys ?? "",
    () => void openDrawingInSession(sessionId),
    {
      preventDefault: true,
      enableOnContentEditable: true,
      enableOnFormTags: false,
    },
    [sessionId],
  );

  return {
    plugins,
    providers: { host, editing, slash },
    handleViewReady,
    handleViewDisposed,
  };
}

/** Contextes du mode Dessin autour de l'éditeur de note (identité stable). */
export function NoteDrawingProviders({
  value,
  children,
}: {
  value: ReturnType<typeof useNoteDrawing>["providers"];
  children: ReactNode;
}) {
  return (
    <DrawingHostContext.Provider value={value.host}>
      <DrawingEditorContext.Provider value={value.editing}>
        <SlashCommandContext.Provider value={value.slash}>
          {children}
        </SlashCommandContext.Provider>
      </DrawingEditorContext.Provider>
    </DrawingHostContext.Provider>
  );
}
