// Figure d'un croquis ou d'un schéma dans la synthèse (spec § 2.3, écran 3).
// Croquis en cours de mise au propre : « Mise au propre du schéma… » ;
// échec : une info discrète et « Réessayer ». Schéma : « Reproduit d'après
// votre croquis · à vérifier », légende de provenance si les deux
// provenances sont là, bascule « Schéma / Croquis » sur place (issue 973),
// « Garder le croquis seul » (Ctrl Z), « Régénérer », menus Style et Type. Image ordinaire : rien.
import { Trans, useLingui } from "@lingui/react/macro";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { CircleNotch, DotsThree, Sparkle } from "@syntheo/ui/components/icons";
import { Button } from "@syntheo/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@syntheo/ui/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverAnchor,
} from "@syntheo/ui/components/ui/popover";
import { Textarea } from "@syntheo/ui/components/ui/textarea";
import { cn } from "@syntheo/utils";

import { DIAGRAM_TYPES, type DiagramType } from "../describe/diagram-schema";
import { type DiagramStyle, provenanceOf } from "../diagram/scene";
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
import { editSketchInSummary } from "./edit-sketch";
import {
  type FigureContext,
  regenerateDiagram,
  regenerateIllustration,
  relayoutDiagram,
  saveEditedDiagram,
} from "./figure-actions";
import { diagramTypeName } from "./labels";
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
import { useAttachmentResolver } from "~/session/hooks/useAttachmentResolver";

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

  function DiagramFooter({
    file,
    busy,
    failed,
    incomplete = false,
    canRegenerate,
    canEditSketch,
    onEditSketch,
    sketchAttachmentId,
    onKeepSketch,
    refocusMoreRef,
    onRegenerate,
    onStyle,
    onType,
    showAlternate,
    canRevert,
    onRevert,
    onEditDiagram,
  }: {
    file: DiagramFile | null;
    busy: boolean;
    failed: boolean;
    /** Le modèle n'a rien rendu : schéma provisoire (QA 0.10.0-6). */
    incomplete?: boolean;
    canRegenerate: boolean;
    canEditSketch?: boolean;
    onEditSketch?: () => void;
    /** `null` : schéma tiré de la synthèse, sans gestes du croquis. */
    sketchAttachmentId: string | null;
    onKeepSketch?: () => void;
    refocusMoreRef: { current: boolean };
    onRegenerate: (instruction?: string) => void;
    onStyle: (style: DiagramStyle) => void;
    onType: (type: DiagramType) => void;
    showAlternate?: FooterProps["showAlternate"];
    canRevert?: boolean;
    onRevert?: () => void;
    /** Édition directe du schéma (issue 983). */
    onEditDiagram?: () => void;
  }) {
    const { t } = useLingui();
    const resolve = useAttachmentResolver(context.sessionId);
    // Issue 973 : le croquis d'origine se voit sur place, à la place du
    // schéma ; un autre croquis (régénéré, modifié) revient au schéma.
    const [view, setView] = useState<"diagram" | "sketch">("diagram");
    const sketchSrc = sketchAttachmentId
      ? (resolve(sketchAttachmentId)?.src ?? null)
      : null;
    const sketchAlt = t`Original sketch`;
    useEffect(() => {
      setView("diagram");
      showAlternate?.(null);
      return () => showAlternate?.(null);
    }, [sketchAttachmentId, showAlternate]);
    const show = (next: "diagram" | "sketch") => {
      setView(next);
      showAlternate?.(
        next === "sketch" && sketchSrc
          ? { src: sketchSrc, alt: sketchAlt }
          : null,
      );
    };
    const provenance = file ? provenanceOf(file.scene) : null;
    const style = file?.look.style;
    const type = file?.scene.type;

    // Issue 992 (maquette A, choix de William) : une ligne. À gauche la
    // mention et la légende ; à droite « Schéma / Croquis », « Modifier »,
    // et le menu « … » qui range le reste.
    const [instructing, setInstructing] = useState(false);
    const instructingRef = useRef(false);
    const canRedo = canRegenerate && !busy;
    const canRestyle = Boolean(file) && !busy;

    return (
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
        <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1">
            <Sparkle className="size-3.5" aria-hidden />
            {sketchAttachmentId ? (
              <Trans>Reproduced from your sketch · check it</Trans>
            ) : (
              <Trans>Proposed by Syntheo from the summary · check it</Trans>
            )}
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
          {incomplete && !failed ? (
            <span>
              <Trans>
                Syntheo could not complete this diagram: it shows your sketch
                only.
              </Trans>
            </span>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-1">
          {busy ? (
            <CircleNotch
              className="text-muted-foreground size-3.5 animate-spin"
              aria-label={t`Updating the diagram`}
            />
          ) : null}
          {sketchAttachmentId ? (
            <div
              role="group"
              aria-label={t({ message: "Show", context: "figure view" })}
              className="bg-muted flex items-center rounded-md p-0.5"
            >
              {(["diagram", "sketch"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={view === option}
                  disabled={
                    option === "sketch" && (!sketchSrc || !showAlternate)
                  }
                  onClick={() => show(option)}
                  className={cn(
                    "focus-visible:ring-ring rounded px-2 py-0.5 transition-colors outline-none focus-visible:ring-2 disabled:opacity-50",
                    view === option
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option === "diagram"
                    ? t({ message: "Diagram", context: "figure view" })
                    : t`Sketch`}
                </button>
              ))}
            </div>
          ) : null}
          {onEditDiagram ? (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2.5"
              aria-label={t`Edit the diagram`}
              disabled={!file || busy}
              onClick={onEditDiagram}
            >
              <Trans>Edit</Trans>
            </Button>
          ) : null}
          <InstructionPopover
            open={instructing}
            onOpenChange={setInstructing}
            onSubmit={(instruction) => {
              refocusMoreRef.current = true;
              onRegenerate(instruction);
            }}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  aria-label={t`More actions`}
                  title={t`More actions`}
                  ref={(button) => {
                    if (button && refocusMoreRef.current) {
                      refocusMoreRef.current = false;
                      button.focus();
                    }
                  }}
                >
                  <DotsThree className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-56"
                // Échap ferme le menu sans quitter la note (useMainShortcuts).
                data-escape-consumer=""
                onCloseAutoFocus={(event) => {
                  // La consigne s'ouvre à la place : le focus va à son champ.
                  if (instructingRef.current) {
                    instructingRef.current = false;
                    event.preventDefault();
                  }
                }}
              >
                <DropdownMenuItem
                  disabled={!canRedo}
                  onSelect={() => onRegenerate()}
                >
                  <Trans>Regenerate</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canRedo}
                  onSelect={() => {
                    instructingRef.current = true;
                    setInstructing(true);
                  }}
                >
                  <Trans>Regenerate with an instruction…</Trans>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                  <Trans>Style</Trans>
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={style}
                  onValueChange={(value) => onStyle(value as DiagramStyle)}
                >
                  <DropdownMenuRadioItem
                    value="diagramme"
                    disabled={!canRestyle}
                  >
                    <Trans>Diagram</Trans>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="tableau" disabled={!canRestyle}>
                    <Trans>Whiteboard</Trans>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                  <Trans>Type</Trans>
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={type}
                  onValueChange={(value) => onType(value as DiagramType)}
                >
                  {DIAGRAM_TYPES.map((option) => (
                    <DropdownMenuRadioItem
                      key={option}
                      value={option}
                      disabled={!canRestyle}
                    >
                      {diagramTypeName(option)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {sketchAttachmentId ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={!canEditSketch || busy}
                      onSelect={() => onEditSketch?.()}
                    >
                      <Trans>Edit the sketch</Trans>
                    </DropdownMenuItem>
                    {canRevert ? (
                      <DropdownMenuItem
                        disabled={busy}
                        onSelect={() => onRevert?.()}
                      >
                        <Trans>Back to the previous sketch</Trans>
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onSelect={() => onKeepSketch?.()}>
                      <Trans>Keep the sketch only</Trans>
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </InstructionPopover>
        </div>
      </div>
    );
  }
}

/** Longueur d'une consigne : une ou deux phrases (spec § 12.8). */
const INSTRUCTION_MAX = 300;

/**
 * « Régénérer avec une consigne… » (décision de William, spec § 12.8) :
 * une ou deux phrases qui orientent la nouvelle passe.
 */
function InstructionPopover({
  open,
  onOpenChange,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (instruction: string) => void;
  /** Ancre : le bouton « … » dont le menu ouvre la consigne (issue 992). */
  children: ReactNode;
}) {
  const { t } = useLingui();
  const [text, setText] = useState("");
  const anchorRef = useRef<HTMLSpanElement>(null);
  const submit = () => {
    const instruction = text.trim();
    if (!instruction) return;
    onOpenChange(false);
    setText("");
    onSubmit(instruction);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span ref={anchorRef} className="inline-flex">
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="flex w-80 flex-col gap-2"
        data-escape-consumer=""
        // QA 0.10.0-13 : sans déclencheur, Radix rendait le focus à BODY ;
        // il revient au bouton « … », comme après le menu.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          anchorRef.current?.querySelector("button")?.focus();
        }}
      >
        <Textarea
          aria-label={t`What should change?`}
          placeholder={t`For example: add the delivery step after the bakehouse.`}
          maxLength={INSTRUCTION_MAX}
          rows={3}
          value={text}
          autoFocus
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">
            {text.length}/{INSTRUCTION_MAX}
          </span>
          <Button size="sm" disabled={!text.trim()} onClick={submit}>
            <Trans>Regenerate this diagram</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
