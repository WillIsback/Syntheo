// Figure d'un croquis ou d'un schéma dans la synthèse (spec § 2.3, écran 3).
// Croquis en cours de mise au propre : « Mise au propre du schéma… » ;
// échec : une info discrète et « Réessayer ». Schéma : « Reproduit d'après
// votre croquis · à vérifier », légende de provenance si les deux
// provenances sont là, bascule « Schéma / Croquis » sur place (issue 973),
// « Garder le croquis seul » (Ctrl Z), « Régénérer », menus Style et Type. Image ordinaire : rien.
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";

import { CircleNotch } from "@syntheo/ui/components/icons";
import { Button } from "@syntheo/ui/components/ui/button";

import type { LayoutOptions } from "../layout/common";
import { DrawingSurface } from "../surface/drawing-surface";
import { useCleanupState } from "./cleanup-status";
import { DiagramEditor, type EditedDiagram } from "./diagram-editor";
import {
  type DiagramFile,
  layoutOptionsFor,
  loadDiagramFonts,
} from "./diagram-file";
import { DiagramFooter } from "./diagram-footer";
import { type FigureContext, saveEditedDiagram } from "./figure-actions";
import { IllustrationFooter } from "./illustration-footer";
import { previousSketchFor } from "./previous-sketch";
import {
  type SketchEditing,
  sketchFigureActions,
} from "./sketch-figure-actions";

import { useLanguageModel } from "~/ai/hooks";

type FooterProps = {
  attrs: Record<string, unknown>;
  update: (
    attrs: Record<string, unknown>,
    options?: { history?: boolean },
  ) => void;
  /** Autre image sur place, à la place du schéma (issue 973). */
  showAlternate?: (view: { src: string; alt: string } | null) => void;
  /** Doubles clics sur le schéma : chaque hausse ouvre l'édition (issue 983). */
  editRequest?: number;
  /** Cache l'image du nœud pendant l'édition sur place. */
  hideImage?: (hidden: boolean) => void;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export function createSummaryFigure(
  context: FigureContext,
  loadFile: (sceneId: string) => Promise<DiagramFile | null>,
) {
  function useDiagramFile(sceneId: string | null) {
    const [file, setFile] = useState<DiagramFile | null>(null);
    useEffect(() => {
      setFile(null);
      if (!sceneId) return;
      let alive = true;
      void loadFile(sceneId).then((loaded) => alive && setFile(loaded));
      return () => {
        alive = false;
      };
    }, [sceneId]);
    return file;
  }

  return function SummaryFigureFooter({
    attrs,
    update,
    showAlternate,
    editRequest = 0,
    hideImage,
  }: FooterProps) {
    const diagramSceneId = text(attrs.diagramSceneId);
    const sketchSceneId = text(attrs.drawingSceneId);
    // QA 0.10.0-13 : après l'envoi d'une consigne, le pied laisse place à
    // « Mise au propre… » ; le bouton « … » reprend le focus à son retour.
    const refocusMoreRef = useRef(false);
    const sketchAttachmentId = diagramSceneId
      ? text(attrs.sketchAttachmentId)
      : sketchSceneId
        ? text(attrs.attachmentId)
        : null;
    const state = useCleanupState(context.sessionId, sketchAttachmentId);
    const model = useLanguageModel();
    const file = useDiagramFile(diagramSceneId);
    const [busy, setBusy] = useState(false);
    // « Modifier le croquis » : scène ouverte dans le cadre de dessin.
    // Point 3 de la QA 0.10.0-5 (option A) : avec les ajouts du schéma
    // reportés dedans, et le croquis tel qu'il était.
    const [editing, setEditing] = useState<SketchEditing | null>(null);
    const [illustrationFailed, setIllustrationFailed] = useState(false);
    // Édition directe du schéma (issue 983) : sur place, sans le modèle.
    const [diagramEditing, setDiagramEditing] = useState<{
      file: DiagramFile;
      options: LayoutOptions;
    } | null>(null);
    const { t } = useLingui();

    async function openDiagramEditor() {
      if (!file || busy || diagramEditing) return;
      await loadDiagramFonts();
      showAlternate?.(null);
      hideImage?.(true);
      setDiagramEditing({ file, options: layoutOptionsFor(file.look) });
    }
    const openRef = useRef(openDiagramEditor);
    openRef.current = openDiagramEditor;
    const seenRequest = useRef(editRequest);
    useEffect(() => {
      if (editRequest <= seenRequest.current) return;
      seenRequest.current = editRequest;
      void openRef.current();
    }, [editRequest]);
    const editingOpen = diagramEditing !== null;
    useEffect(() => {
      if (!editingOpen) return;
      return () => hideImage?.(false);
    }, [editingOpen, hideImage]);

    if (diagramEditing && diagramSceneId) {
      const opened = diagramEditing;
      const close = () => {
        setDiagramEditing(null);
        hideImage?.(false);
      };
      const finishDiagramEdit = async (edited: EditedDiagram) => {
        close();
        setBusy(true);
        try {
          const next = await saveEditedDiagram(context, {
            file: opened.file,
            scene: edited.scene,
            model: opened.file.model,
            edits: edited.edits,
            sketch: {
              attachmentId: sketchAttachmentId,
              sceneId: sketchAttachmentId ? sketchSceneId : null,
            },
          });
          // Un seul pas de Ctrl Z annule toute la séance.
          update({ ...next });
        } catch (error) {
          console.warn("[drawing] diagram edit failed", error);
        } finally {
          setBusy(false);
        }
      };
      return (
        <DiagramEditor
          file={opened.file}
          options={opened.options}
          onFinish={(edited) => void finishDiagramEdit(edited)}
          onCancel={close}
        />
      );
    }

    // Lot 11 (spec § 11.3) : schéma tiré de la synthèse, sans croquis.
    if (diagramSceneId && !sketchAttachmentId) {
      return (
        <IllustrationFooter
          context={context}
          diagramSceneId={diagramSceneId}
          file={file}
          model={model}
          update={update}
          busy={busy}
          setBusy={setBusy}
          failed={illustrationFailed}
          setFailed={setIllustrationFailed}
          refocusMoreRef={refocusMoreRef}
          onEditDiagram={() => void openDiagramEditor()}
        />
      );
    }

    if (!sketchAttachmentId) return null;

    const { regenerate, relayout, keepSketch, startEdit, finishEdit, revert } =
      sketchFigureActions({
        context,
        attrs,
        update,
        sketch: { attachmentId: sketchAttachmentId, sceneId: sketchSceneId },
        diagramSceneId,
        file,
        model,
        busy,
        setBusy,
        editing,
        setEditing,
        drawingLabel: t`Drawing`,
      });
    if (editing) {
      return (
        <DrawingSurface
          initialScene={editing.projection.scene}
          // Décision de William (QA 0.10.0-4) : Échap ne relance pas le
          // modèle ; on sort par Terminer ou Annuler.
          escapeFinishes={false}
          cancelable
          onFinish={(edited) => void finishEdit(edited)}
          onCancel={() => setEditing(null)}
        />
      );
    }

    if (state === "pending") {
      return (
        <p
          role="status"
          className="text-muted-foreground mt-1.5 flex items-center gap-1.5 text-xs"
        >
          <CircleNotch className="size-3.5 animate-spin" aria-hidden />
          <Trans>Tidying up the diagram…</Trans>
        </p>
      );
    }

    if (!diagramSceneId) {
      if (state !== "failed") return null;
      return (
        <p className="text-muted-foreground mt-1.5 flex items-center gap-1 text-xs">
          <Trans>Diagram not tidied up</Trans>
          <span aria-hidden>·</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5"
            disabled={!model}
            onClick={() => void regenerate()}
          >
            <Trans>Try again</Trans>
          </Button>
        </p>
      );
    }

    return (
      <DiagramFooter
        sessionId={context.sessionId}
        refocusMoreRef={refocusMoreRef}
        file={file}
        busy={busy}
        failed={state === "failed"}
        incomplete={state === "incomplete"}
        canRegenerate={Boolean(model && sketchSceneId)}
        canEditSketch={Boolean(sketchSceneId)}
        onEditSketch={() => {
          showAlternate?.(null);
          void startEdit();
        }}
        showAlternate={showAlternate}
        sketchAttachmentId={sketchAttachmentId}
        canRevert={Boolean(
          previousSketchFor(context.sessionId, sketchAttachmentId),
        )}
        onRevert={revert}
        onKeepSketch={() => void keepSketch()}
        onRegenerate={(instruction) => void regenerate(instruction)}
        onStyle={(style) => void relayout({ style })}
        onType={(type) => void relayout({ type })}
        onEditDiagram={() => void openDiagramEditor()}
      />
    );
  };
}
