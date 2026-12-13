// Figure d'un croquis ou d'un schéma dans la synthèse (spec § 2.3, écran 3).
// Croquis en cours de mise au propre : « Mise au propre du schéma… » ;
// échec : une info discrète et « Réessayer ». Schéma : « Reproduit d'après
// votre croquis · à vérifier », légende de provenance si les deux
// provenances sont là, « Voir le croquis d'origine », « Garder le croquis
// seul » (Ctrl Z), « Régénérer », menus Style et Type. Image ordinaire : rien.
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { CircleNotch, Sparkle } from "@syntheo/ui/components/icons";
import { Button } from "@syntheo/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@syntheo/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@syntheo/ui/components/ui/dropdown-menu";
import { cn } from "@syntheo/utils";

import { DIAGRAM_TYPES, type DiagramType } from "../describe/diagram-schema";
import { type DiagramStyle, provenanceOf } from "../diagram/scene";
import { loadDrawingScene } from "../frame/store";
import type { SketchScene } from "../sketch/scene";
import { DrawingSurface } from "../surface/drawing-surface";
import { setCleanupState, useCleanupState } from "./cleanup-status";
import type { DiagramFile } from "./diagram-file";
import { editSketchInSummary } from "./edit-sketch";
import {
  type FigureContext,
  regenerateDiagram,
  relayoutDiagram,
} from "./figure-actions";
import { diagramTypeName } from "./labels";
import { syncSketchInNotes } from "./note-sync";

import { useLanguageModel } from "~/ai/hooks";
import { useAttachmentResolver } from "~/session/hooks/useAttachmentResolver";

type FooterProps = {
  attrs: Record<string, unknown>;
  update: (attrs: Record<string, unknown>) => void;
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

  return function SummaryFigureFooter({ attrs, update }: FooterProps) {
    const diagramSceneId = text(attrs.diagramSceneId);
    const sketchSceneId = text(attrs.drawingSceneId);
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
    const [editing, setEditing] = useState<SketchScene | null>(null);
    const { t } = useLingui();

    if (!sketchAttachmentId) return null;

    const sketch = { attachmentId: sketchAttachmentId, sceneId: sketchSceneId };

    async function regenerate() {
      if (!model || !sketch.sceneId || !sketchAttachmentId) return;
      setCleanupState(context.sessionId, sketchAttachmentId, "pending");
      try {
        const next = await regenerateDiagram(context, {
          model,
          sketch: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
          forced: file?.scene.style ?? null,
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

    async function startEdit() {
      if (!sketch.sceneId) return;
      const scene = await loadDrawingScene(
        context.deps,
        context.sessionId,
        sketch.sceneId,
      );
      if (scene) setEditing(scene);
    }

    async function finishEdit(edited: { scene: SketchScene; png: Uint8Array }) {
      setEditing(null);
      if (!sketchAttachmentId || !sketch.sceneId) return;
      setCleanupState(context.sessionId, sketchAttachmentId, "pending");
      try {
        const result = await editSketchInSummary(
          context,
          {
            model,
            old: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
            scene: edited.scene,
            png: edited.png,
            altPrefix: t`Drawing`,
            forced: file?.scene.style ?? null,
          },
          {
            syncNotes: (old, next) =>
              syncSketchInNotes(context.sessionId, old, next),
          },
        );
        setCleanupState(context.sessionId, sketchAttachmentId, null);
        update({ ...result.attrs });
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
          initialScene={editing}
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
        file={file}
        busy={busy}
        failed={state === "failed"}
        canRegenerate={Boolean(model && sketch.sceneId)}
        canEditSketch={Boolean(sketch.sceneId)}
        onEditSketch={() => void startEdit()}
        sketchAttachmentId={sketchAttachmentId}
        onKeepSketch={() =>
          update({
            attachmentId: sketchAttachmentId,
            src: null,
            diagramSceneId: null,
            sketchAttachmentId: null,
          })
        }
        onRegenerate={() => void regenerate()}
        onStyle={(style) => void relayout({ style })}
        onType={(type) => void relayout({ type })}
      />
    );
  };

  function DiagramFooter({
    file,
    busy,
    failed,
    canRegenerate,
    canEditSketch,
    onEditSketch,
    sketchAttachmentId,
    onKeepSketch,
    onRegenerate,
    onStyle,
    onType,
  }: {
    file: DiagramFile | null;
    busy: boolean;
    failed: boolean;
    canRegenerate: boolean;
    canEditSketch: boolean;
    onEditSketch: () => void;
    sketchAttachmentId: string;
    onKeepSketch: () => void;
    onRegenerate: () => void;
    onStyle: (style: DiagramStyle) => void;
    onType: (type: DiagramType) => void;
  }) {
    const { t } = useLingui();
    const [showSketch, setShowSketch] = useState(false);
    // Issue 964 : ajusté à la fenêtre d'abord, taille réelle à la demande.
    const [sketchZoom, setSketchZoom] = useState<"fit" | "actual">("fit");
    // Alpha 0.10.0-2 (D1) : revenu à l'ajusté, la fenêtre restait défilée
    // là où la taille réelle l'avait laissée, sans plus rien à défiler.
    const sketchDialogRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const dialog = sketchDialogRef.current;
      if (sketchZoom !== "fit" || !dialog) return;
      dialog.scrollLeft = 0;
      dialog.scrollTop = 0;
    }, [sketchZoom]);
    const resolve = useAttachmentResolver(context.sessionId);
    const provenance = file ? provenanceOf(file.scene) : null;
    const style = file?.look.style;
    const type = file?.scene.type;

    return (
      <div className="mt-1.5 flex flex-col gap-1 text-xs">
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1">
            <Sparkle className="size-3.5" aria-hidden />
            <Trans>Reproduced from your sketch · check it</Trans>
          </span>
          {provenance?.croquis && provenance.ajout ? (
            <span className="flex items-center gap-3">
              <span className="text-user-ink">
                <Trans>Your sketch</Trans>
              </span>
              <span className="text-foreground">
                <Trans>Added by Syntheo</Trans>
              </span>
            </span>
          ) : null}
          {failed ? (
            <span>
              <Trans>Regeneration failed, the diagram is unchanged.</Trans>
            </span>
          ) : null}
        </div>
        <div className="-ml-1.5 flex flex-wrap items-center gap-0.5">
          <Button variant="ghost" size="sm" onClick={() => setShowSketch(true)}>
            <Trans>See the original sketch</Trans>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!canEditSketch || busy}
            onClick={onEditSketch}
          >
            <Trans>Edit the sketch</Trans>
          </Button>
          <Button variant="ghost" size="sm" onClick={onKeepSketch}>
            <Trans>Keep the sketch only</Trans>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!canRegenerate || busy}
            onClick={onRegenerate}
          >
            <Trans>Regenerate</Trans>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" disabled={!file || busy}>
                <Trans>Style</Trans>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup
                value={style}
                onValueChange={(value) => onStyle(value as DiagramStyle)}
              >
                <DropdownMenuRadioItem value="diagramme">
                  <Trans>Diagram</Trans>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="tableau">
                  <Trans>Whiteboard</Trans>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" disabled={!file || busy}>
                <Trans>Type</Trans>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup
                value={type}
                onValueChange={(value) => onType(value as DiagramType)}
              >
                {DIAGRAM_TYPES.map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    {diagramTypeName(option)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {busy ? (
            <CircleNotch
              className="text-muted-foreground size-3.5 animate-spin"
              aria-label={t`Updating the diagram`}
            />
          ) : null}
        </div>
        <Dialog
          open={showSketch}
          onOpenChange={(open) => {
            setShowSketch(open);
            if (!open) setSketchZoom("fit");
          }}
        >
          <DialogContent
            ref={sketchDialogRef}
            className="max-h-[90vh] max-w-[90vw] overflow-auto"
          >
            <div className="flex items-center justify-between gap-3 pr-8">
              <DialogTitle>
                <Trans>Original sketch</Trans>
              </DialogTitle>
              {resolve(sketchAttachmentId)?.src ? (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline"
                  onClick={() =>
                    setSketchZoom((zoom) => (zoom === "fit" ? "actual" : "fit"))
                  }
                >
                  {sketchZoom === "fit" ? t`Actual size` : t`Fit to window`}
                </button>
              ) : null}
            </div>
            {resolve(sketchAttachmentId)?.src ? (
              <img
                src={resolve(sketchAttachmentId)!.src}
                alt={t`Original sketch`}
                data-zoom={sketchZoom}
                className={cn(
                  "bg-card rounded-md",
                  sketchZoom === "fit"
                    ? "mx-auto max-h-[75vh] max-w-full object-contain"
                    : "max-w-none",
                )}
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                <Trans>The original sketch cannot be found.</Trans>
              </p>
            )}
          </DialogContent>
        </Dialog>
      </div>
    );
  }
}
