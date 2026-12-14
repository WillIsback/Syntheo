// Pied d'un schéma tiré de la synthèse, sans croquis (lot 11, spec § 11.3) :
// « Régénérer » repart de la synthèse, Style et Type remettent en page.
import type { DiagramType } from "../describe/diagram-schema";
import type { DiagramStyle } from "../diagram/scene";
import type { DiagramFile } from "./diagram-file";
import { DiagramFooter } from "./diagram-footer";
import {
  type FigureContext,
  regenerateIllustration,
  relayoutDiagram,
} from "./figure-actions";

import type { useLanguageModel } from "~/ai/hooks";

export function IllustrationFooter({
  context,
  diagramSceneId,
  file,
  model,
  update,
  busy,
  setBusy,
  failed,
  setFailed,
  refocusMoreRef,
  onEditDiagram,
}: {
  context: FigureContext;
  diagramSceneId: string;
  file: DiagramFile | null;
  model: ReturnType<typeof useLanguageModel>;
  update: (attrs: Record<string, unknown>) => void;
  /** Partagé avec l'édition directe, qui ne s'ouvre pas pendant un calcul. */
  busy: boolean;
  setBusy: (busy: boolean) => void;
  failed: boolean;
  setFailed: (failed: boolean) => void;
  refocusMoreRef: { current: boolean };
  onEditDiagram: () => void;
}) {
  const regenerateFromSummary = async (instruction?: string) => {
    if (!model || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const next = await regenerateIllustration(context, {
        model,
        forced: file?.scene.style ?? null,
        ...(instruction?.trim() ? { instruction: instruction.trim() } : {}),
      });
      if (next) update({ ...next });
      else setFailed(true);
    } catch (error) {
      console.warn("[drawing] illustration regenerate failed", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const relayoutIllustration = async (change: {
    style?: DiagramStyle;
    type?: DiagramType;
  }) => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await relayoutDiagram(context, {
        diagramSceneId,
        sketch: { attachmentId: null, sceneId: null },
        ...change,
      });
      if (next) update({ ...next });
    } catch (error) {
      console.warn("[drawing] relayout failed", error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DiagramFooter
      sessionId={context.sessionId}
      refocusMoreRef={refocusMoreRef}
      file={file}
      busy={busy}
      failed={failed}
      canRegenerate={Boolean(model)}
      sketchAttachmentId={null}
      onRegenerate={(instruction) => void regenerateFromSummary(instruction)}
      onStyle={(style) => void relayoutIllustration({ style })}
      onType={(type) => void relayoutIllustration({ type })}
      onEditDiagram={onEditDiagram}
    />
  );
}
