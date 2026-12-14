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

import type { DiagramType } from "../describe/diagram-schema";
import type { DiagramStyle } from "../diagram/scene";
import { drawingAlt, loadDrawingScene } from "../frame/store";
import type { LayoutOptions } from "../layout/common";
import type { SketchScene } from "../sketch/scene";
import { DrawingSurface } from "../surface/drawing-surface";
import { setCleanupState, useCleanupState } from "./cleanup-status";
import { DiagramEditor, type EditedDiagram } from "./diagram-editor";
import {
  type DiagramFile,
  layoutOptionsFor,
  loadDiagramFonts,
} from "./diagram-file";
import { DiagramFooter } from "./diagram-footer";
import { editSketchInSummary } from "./edit-sketch";
import {
  type FigureContext,
  regenerateDiagram,
  regenerateIllustration,
  relayoutDiagram,
  saveEditedDiagram,
} from "./figure-actions";
import { syncSketchInNotes } from "./note-sync";
import {
  forgetPreviousSketch,
  pickFigureAttrs,
  previousSketchFor,
  rememberPreviousSketch,
} from "./previous-sketch";
import {
  type Projection,
  projectAdditions,
  withDeclined,
} from "./project-additions";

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
    const [editing, setEditing] = useState<{
      original: SketchScene;
      projection: Projection;
    } | null>(null);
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
      const regenerateFromSummary = async (instruction?: string) => {
        if (!model || busy) return;
        setBusy(true);
        setIllustrationFailed(false);
        try {
          const next = await regenerateIllustration(context, {
            model,
            forced: file?.scene.style ?? null,
            ...(instruction?.trim() ? { instruction: instruction.trim() } : {}),
          });
          if (next) update({ ...next });
          else setIllustrationFailed(true);
        } catch (error) {
          console.warn("[drawing] illustration regenerate failed", error);
          setIllustrationFailed(true);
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
          failed={illustrationFailed}
          canRegenerate={Boolean(model)}
          sketchAttachmentId={null}
          onRegenerate={(instruction) =>
            void regenerateFromSummary(instruction)
          }
          onStyle={(style) => void relayoutIllustration({ style })}
          onType={(type) => void relayoutIllustration({ type })}
          onEditDiagram={() => void openDiagramEditor()}
        />
      );
    }

    if (!sketchAttachmentId) return null;

    const sketch = { attachmentId: sketchAttachmentId, sceneId: sketchSceneId };

    async function regenerate(instruction?: string) {
      if (!model || !sketch.sceneId || !sketchAttachmentId) return;
      setCleanupState(context.sessionId, sketchAttachmentId, "pending");
      try {
        const next = await regenerateDiagram(context, {
          model,
          sketch: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
          forced: file?.scene.style ?? null,
          ...(instruction?.trim() ? { instruction: instruction.trim() } : {}),
          ...(file?.edits ? { edits: file.edits } : {}),
        });
        if (!next) {
          setCleanupState(context.sessionId, sketchAttachmentId, "failed");
          return;
        }
        update({ ...next });
        setCleanupState(context.sessionId, sketchAttachmentId, null);
      } catch (error) {
        console.warn("[drawing] regenerate failed", error);
        setCleanupState(context.sessionId, sketchAttachmentId, "failed");
      }
    }

    async function relayout(change: {
      style?: DiagramStyle;
      type?: DiagramType;
    }) {
      if (!diagramSceneId || busy) return;
      setBusy(true);
      try {
        const next = await relayoutDiagram(context, {
          diagramSceneId,
          sketch,
          ...change,
        });
        if (next) update({ ...next });
      } catch (error) {
        console.warn("[drawing] relayout failed", error);
      } finally {
        setBusy(false);
      }
    }

    // QA 0.10.0-13 : le croquis seul reprend son propre texte alternatif.
    async function keepSketch() {
      let scene: SketchScene | null = null;
      try {
        if (sketch.sceneId) {
          scene = await loadDrawingScene(
            context.deps,
            context.sessionId,
            sketch.sceneId,
          );
        }
      } catch {
        // Scène illisible : texte alternatif court.
      }
      update({
        attachmentId: sketchAttachmentId,
        src: null,
        diagramSceneId: null,
        sketchAttachmentId: null,
        alt: scene ? drawingAlt(t`Drawing`, scene) : t`Drawing`,
      });
    }

    async function startEdit() {
      if (!sketch.sceneId) return;
      const scene = await loadDrawingScene(
        context.deps,
        context.sessionId,
        sketch.sceneId,
      );
      if (!scene) return;
      const projection = file
        ? projectAdditions(scene, file.scene)
        : { scene, projected: {} };
      setEditing({ original: scene, projection });
    }

    async function finishEdit(edited: { scene: SketchScene; png: Uint8Array }) {
      const opened = editing;
      setEditing(null);
      const scene = opened
        ? withDeclined(
            edited.scene,
            opened.original,
            opened.projection.projected,
          )
        : edited.scene;
      if (!sketchAttachmentId || !sketch.sceneId) return;
      setCleanupState(context.sessionId, sketchAttachmentId, "pending");
      const before = pickFigureAttrs(attrs);
      let notesBefore: Awaited<ReturnType<typeof syncSketchInNotes>> = null;
      try {
        const result = await editSketchInSummary(
          context,
          {
            model,
            old: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
            scene,
            png: edited.png,
            altPrefix: t`Drawing`,
            forced: file?.scene.style ?? null,
            ...(file?.edits ? { edits: file.edits } : {}),
          },
          {
            syncNotes: async (old, next) => {
              notesBefore = await syncSketchInNotes(
                context.sessionId,
                old,
                next,
              );
            },
          },
        );
        setCleanupState(context.sessionId, sketchAttachmentId, null);
        // Décision de William (QA 0.10.0-3) : hors de Ctrl Z, avec
        // « Revenir au croquis précédent » à la place.
        rememberPreviousSketch(
          context.sessionId,
          result.attrs.sketchAttachmentId,
          { summary: before, notes: notesBefore },
        );
        update({ ...result.attrs }, { history: false });
        if (!result.regenerated) {
          setCleanupState(
            context.sessionId,
            result.attrs.sketchAttachmentId,
            "failed",
          );
        }
      } catch (error) {
        console.warn("[drawing] sketch edit failed", error);
        setCleanupState(context.sessionId, sketchAttachmentId, "failed");
      }
    }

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
        canRegenerate={Boolean(model && sketch.sceneId)}
        canEditSketch={Boolean(sketch.sceneId)}
        onEditSketch={() => {
          showAlternate?.(null);
          void startEdit();
        }}
        showAlternate={showAlternate}
        sketchAttachmentId={sketchAttachmentId}
        canRevert={Boolean(
          previousSketchFor(context.sessionId, sketchAttachmentId),
        )}
        onRevert={() => {
          const previous = previousSketchFor(
            context.sessionId,
            sketchAttachmentId,
          );
          if (!previous) return;
          forgetPreviousSketch(context.sessionId, sketchAttachmentId);
          update({ ...previous.summary }, { history: false });
          if (previous.notes) {
            void syncSketchInNotes(
              context.sessionId,
              sketchAttachmentId,
              previous.notes,
            ).catch((error: unknown) =>
              console.warn("[drawing] notes revert failed", error),
            );
          }
        }}
        onKeepSketch={() => void keepSketch()}
        onRegenerate={(instruction) => void regenerate(instruction)}
        onStyle={(style) => void relayout({ style })}
        onType={(type) => void relayout({ type })}
        onEditDiagram={() => void openDiagramEditor()}
      />
    );
  };
}
