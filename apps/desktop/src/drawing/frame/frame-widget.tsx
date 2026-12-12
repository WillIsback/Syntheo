// Cadre de dessin posé dans la note par `drawingFramePlugin` : charge la
// scène d'un dessin réédité, affiche la surface, enregistre le résultat et
// remplace le cadre par l'image en une seule transaction.
import {
  useEditorEventCallback,
  useEditorState,
  type WidgetViewComponentProps,
} from "@handlewithcare/react-prosemirror";
import { useLingui } from "@lingui/react/macro";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useState,
} from "react";

import type { SketchScene } from "../sketch/scene";
import { DrawingSurface } from "../surface/drawing-surface";
import {
  closeDrawingTransaction,
  drawingFrameKey,
  finishDrawingTransaction,
} from "./frame-state";
import { loadDrawingScene, saveDrawing } from "./store";
import { useDrawingStore } from "./use-drawing-store";

/** Session de la note où l'on dessine, fournie par l'éditeur de note. */
export const DrawingHostContext = createContext<{ sessionId: string } | null>(
  null,
);

function FrameBody({ sessionId }: { sessionId: string }) {
  const { t } = useLingui();
  const state = useEditorState();
  const frame = drawingFrameKey.getState(state);
  const { deps, refresh } = useDrawingStore(sessionId);
  const sceneId = frame?.replace?.sceneId ?? null;
  const [initial, setInitial] = useState<SketchScene | null | undefined>(
    sceneId ? undefined : null,
  );

  useEffect(() => {
    if (!sceneId) return;
    let alive = true;
    void loadDrawingScene(deps, sessionId, sceneId).then((scene) => {
      if (alive) setInitial(scene);
    });
    return () => {
      alive = false;
    };
  }, [deps, sceneId, sessionId]);

  const cancel = useEditorEventCallback((view) => {
    view.dispatch(closeDrawingTransaction(view.state));
  });

  const finish = useEditorEventCallback(
    async (view, result: { scene: SketchScene; png: Uint8Array }) => {
      try {
        const attrs = await saveDrawing(deps, sessionId, {
          ...result,
          altPrefix: t`Drawing`,
        });
        refresh();
        const tr = finishDrawingTransaction(view.state, attrs);
        view.dispatch(tr ?? closeDrawingTransaction(view.state));
        view.focus();
      } catch (error) {
        console.error("[drawing] save failed", error);
        view.dispatch(closeDrawingTransaction(view.state));
      }
    },
  );

  if (initial === undefined) {
    return (
      <div className="text-muted-foreground my-2 text-sm">{t`Opening drawing…`}</div>
    );
  }
  return (
    <DrawingSurface
      key={frame?.id}
      initialScene={initial}
      onFinish={(result) => void finish(result)}
      onCancel={() => cancel()}
    />
  );
}

export const DrawingFrameWidget = forwardRef<
  HTMLDivElement,
  WidgetViewComponentProps
>(function DrawingFrameWidget(
  { widget: _widget, getPos: _getPos, ...rest },
  ref,
) {
  const host = useContext(DrawingHostContext);
  return (
    <div ref={ref} {...rest} contentEditable={false} className="block">
      {host ? <FrameBody sessionId={host.sessionId} /> : null}
    </div>
  );
});
