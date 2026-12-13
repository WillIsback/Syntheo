import {
  type NodeViewComponentProps,
  useEditorEventCallback,
  useIsNodeSelected,
  useStopEvent,
} from "@handlewithcare/react-prosemirror";
import type { NodeSpec } from "prosemirror-model";
import { forwardRef, useCallback, useRef, useState } from "react";

import { cn } from "@syntheo/utils";

import {
  useAttachmentEditingEnabled,
  useAttachmentResolver,
} from "./attachment-resolver";
import { setDragThumbnail } from "./drag-thumbnail";
import { useDrawingEditor } from "./drawing-editor";
import { getSafeNodePos } from "./error-boundary";
import { useSettledSrc } from "./settled-src";
import { ZoomableImage } from "./zoomable-image";

const MIN_IMAGE_WIDTH = 15;
const MAX_IMAGE_WIDTH = 100;
const DEFAULT_IMAGE_WIDTH = 80;

export function listenForImageResize({
  onCancel,
  onCommit,
  onMove,
}: {
  onCancel: () => void;
  onCommit: () => void;
  onMove: (event: PointerEvent) => void;
}) {
  let active = true;
  const cleanup = () => {
    if (!active) return;
    active = false;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", handleCommit);
    window.removeEventListener("pointercancel", handleCancel);
    window.removeEventListener("blur", handleCancel);
  };
  const handleCommit = () => {
    cleanup();
    onCommit();
  };
  const handleCancel = () => {
    cleanup();
    onCancel();
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", handleCommit);
  window.addEventListener("pointercancel", handleCancel);
  window.addEventListener("blur", handleCancel);
  return cleanup;
}

function clampImageWidth(value: number) {
  if (Number.isNaN(value)) return DEFAULT_IMAGE_WIDTH;
  return Math.min(
    MAX_IMAGE_WIDTH,
    Math.max(MIN_IMAGE_WIDTH, Math.round(value)),
  );
}

export function parseImageMetadata(title?: string) {
  const match = title?.match(/^char-editor-width=(\d{1,3})(?:\|(.*))?$/s);
  return {
    editorWidth:
      match && match.length >= 1
        ? clampImageWidth(parseInt(match[1], 10))
        : undefined,
    title: match && match.length >= 2 ? match[2] : title,
  };
}

export const imageNodeSpec: NodeSpec = {
  group: "block",
  draggable: true,
  attrs: {
    src: { default: null },
    alt: { default: null },
    title: { default: null },
    attachmentId: { default: null },
    sharedAttachmentId: { default: null },
    editorWidth: { default: DEFAULT_IMAGE_WIDTH },
    // Scène d'un dessin du mode Dessin (issue 755) : pièce jointe JSON relue
    // à la réédition, absente pour une image ordinaire.
    drawingSceneId: { default: null },
    // Schéma mis au propre dans la synthèse (issue 758) : scène du schéma et
    // PNG du croquis d'origine, absents pour toute autre image.
    diagramSceneId: { default: null },
    sketchAttachmentId: { default: null },
  },
  parseDOM: [
    {
      tag: "img[src]",
      getAttrs(dom) {
        const el = dom as HTMLElement;
        const title = el.getAttribute("title") ?? undefined;
        const metadata = parseImageMetadata(title);
        return {
          src: el.getAttribute("src"),
          alt: el.getAttribute("alt"),
          title: metadata.title,
          attachmentId: el.getAttribute("data-attachment-id"),
          sharedAttachmentId: el.getAttribute("data-shared-attachment-id"),
          drawingSceneId: el.getAttribute("data-drawing-scene-id"),
          diagramSceneId: el.getAttribute("data-diagram-scene-id"),
          sketchAttachmentId: el.getAttribute("data-sketch-attachment-id"),
          editorWidth: clampImageWidth(
            parseInt(
              el.getAttribute("data-editor-width") ??
                String(metadata.editorWidth),
              10,
            ),
          ),
        };
      },
    },
  ],
  toDOM(node) {
    const attrs: Record<string, string> = {};
    if (node.attrs.src) attrs.src = node.attrs.src;
    if (node.attrs.alt) attrs.alt = node.attrs.alt;
    if (node.attrs.title) attrs.title = node.attrs.title;
    if (node.attrs.attachmentId) {
      attrs["data-attachment-id"] = node.attrs.attachmentId;
    }
    if (node.attrs.sharedAttachmentId) {
      attrs["data-shared-attachment-id"] = node.attrs.sharedAttachmentId;
    }
    if (node.attrs.drawingSceneId) {
      attrs["data-drawing-scene-id"] = node.attrs.drawingSceneId;
    }
    if (node.attrs.diagramSceneId) {
      attrs["data-diagram-scene-id"] = node.attrs.diagramSceneId;
    }
    if (node.attrs.sketchAttachmentId) {
      attrs["data-sketch-attachment-id"] = node.attrs.sketchAttachmentId;
    }
    if (node.attrs.editorWidth) {
      attrs["data-editor-width"] = String(node.attrs.editorWidth);
    }
    return ["img", attrs];
  },
};

// Dernière adresse affichée pour chaque pièce jointe (issue 661) : à
// l'enregistrement, la note ne garde que l'identifiant de la pièce jointe
// (`normalizePortableAttachmentUrls`). Tant que le résolveur ne la connaît pas
// encore, l'image garde l'adresse avec laquelle elle a été insérée au lieu de
// s'afficher vide.
const knownAttachmentSrc = new Map<string, string>();

export const ResizableImageView = forwardRef<
  HTMLDivElement,
  NodeViewComponentProps
>(function ResizableImageView({ nodeProps, ...htmlAttrs }, ref) {
  const { node, getPos } = nodeProps;
  const resolveAttachment = useAttachmentResolver();
  const attachmentEditingEnabled = useAttachmentEditingEnabled();
  const attachmentId =
    typeof node.attrs.sharedAttachmentId === "string"
      ? node.attrs.sharedAttachmentId
      : node.attrs.attachmentId;
  const resolvedAttachment =
    typeof attachmentId === "string" ? resolveAttachment?.(attachmentId) : null;
  const directSrc =
    resolvedAttachment?.src ??
    (typeof node.attrs.src === "string" && node.attrs.src
      ? node.attrs.src
      : null);
  if (typeof attachmentId === "string" && directSrc) {
    knownAttachmentSrc.set(attachmentId, directSrc);
  }
  const imageSrc =
    directSrc ??
    (typeof attachmentId === "string"
      ? knownAttachmentSrc.get(attachmentId)
      : undefined);
  // L'ancienne image reste jusqu'au décodage de la nouvelle (pas de trou).
  const shownSrc = useSettledSrc(imageSrc ?? undefined);
  const [isHovered, setIsHovered] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  // Dessin redessiné en direct par l'application : le PNG est caché et
  // l'anneau de sélection passe au cadre.
  const [liveReady, setLiveReady] = useState(false);
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const activeResizeCleanupRef = useRef<(() => void) | null>(null);
  const attachContainer = useCallback((element: HTMLDivElement | null) => {
    if (!element) {
      activeResizeCleanupRef.current?.();
      activeResizeCleanupRef.current = null;
      containerRef.current = null;
      return;
    }

    containerRef.current = element;
    return () => {
      activeResizeCleanupRef.current?.();
      activeResizeCleanupRef.current = null;
      if (containerRef.current === element) {
        containerRef.current = null;
      }
    };
  }, []);
  // Le pied de figure (croquis rouvert, menus) garde ses événements : une
  // touche tapée dans un texte du croquis ne doit pas remplacer le schéma
  // sélectionné dans la note (alpha 0.10.0-3).
  const footerRef = useRef<HTMLDivElement>(null);
  // Autre image montrée sur place par le pied de figure (issue 973 : le
  // croquis d'origine à la place du schéma) ; ses gestes de zoom sont à elle.
  const [alternate, setAlternate] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  const alternateRef = useRef<HTMLDivElement>(null);
  // Édition directe du schéma (issue 983) : double clic transmis au pied de
  // figure, qui cache l'image tant qu'il l'édite sur place.
  const [diagramEditRequest, setDiagramEditRequest] = useState(0);
  const [imageHidden, setImageHidden] = useState(false);
  useStopEvent((_view, event) => {
    const target = event.target;
    if (!(target instanceof Node)) return false;
    return (
      !!footerRef.current?.contains(target) ||
      !!alternateRef.current?.contains(target)
    );
  });

  const updateAttributes = useEditorEventCallback(
    (view, attrs: Record<string, unknown>, options?: { history?: boolean }) => {
      if (!view) return;
      const pos = getSafeNodePos(getPos);
      if (pos === null) return;

      const tr = view.state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        ...attrs,
      });
      view.dispatch(
        options?.history === false ? tr.setMeta("addToHistory", false) : tr,
      );
    },
  );

  const isSelected = useIsNodeSelected();
  const drawingEditing = useDrawingEditor();
  const drawingSceneId =
    typeof node.attrs.drawingSceneId === "string"
      ? node.attrs.drawingSceneId
      : null;
  const diagramSceneId =
    typeof node.attrs.diagramSceneId === "string"
      ? node.attrs.diagramSceneId
      : null;
  const handleDoubleClick = useEditorEventCallback((view) => {
    if (!view || !drawingEditing?.edit || !drawingSceneId) return;
    if (diagramSceneId) return;
    if (!attachmentEditingEnabled) return;
    const pos = getSafeNodePos(getPos);
    if (pos === null) return;
    drawingEditing.edit(view, { pos, sceneId: drawingSceneId });
  });

  // we register all resize event handlers during resize start and unregister them on resize end.
  // all drag state lives inside this callback scope.
  // during a drag, draftWidth is a pixel value for immediate visual feedback.
  // once the drag ends, draftWidth resets to null and we calculate and persist the percentage as attributes.
  const handleResizeStart = useCallback(
    (
      direction: "left" | "right",
      event: React.PointerEvent<HTMLButtonElement>,
    ) => {
      const containerEl = containerRef.current;
      const imageEl = imageRef.current;
      if (!attachmentEditingEnabled || !containerEl || !imageEl) return;

      event.preventDefault();
      event.stopPropagation();
      activeResizeCleanupRef.current?.();
      activeResizeCleanupRef.current = null;

      const editorEl = containerEl.closest(".ProseMirror");
      const maxWidth =
        editorEl?.getBoundingClientRect().width ??
        containerEl.getBoundingClientRect().width;
      const startWidth = imageEl.getBoundingClientRect().width;
      const startX = event.clientX;

      let currentWidth = startWidth;
      setIsResizing(true);
      setDraftWidth(startWidth);

      const handlePointerMove = (e: PointerEvent) => {
        const deltaX = (e.clientX - startX) * (direction === "left" ? -1 : 1);
        currentWidth = Math.min(maxWidth, Math.max(120, startWidth + deltaX));
        setDraftWidth(currentWidth);
      };

      const resetDraft = () => {
        setIsResizing(false);
        setDraftWidth(null);
      };
      let releaseListeners = () => {};
      const clearActiveResize = () => {
        if (activeResizeCleanupRef.current === releaseListeners) {
          activeResizeCleanupRef.current = null;
        }
      };
      releaseListeners = listenForImageResize({
        onMove: handlePointerMove,
        onCommit: () => {
          clearActiveResize();
          updateAttributes({
            editorWidth: clampImageWidth((currentWidth / maxWidth) * 100),
          });
          resetDraft();
        },
        onCancel: () => {
          clearActiveResize();
          resetDraft();
        },
      });
      activeResizeCleanupRef.current = releaseListeners;
    },
    [attachmentEditingEnabled, updateAttributes],
  );

  const ring = isSelected
    ? "ring-foreground/55 ring-offset-card ring-1 ring-offset-2"
    : isHovered
      ? "ring-border ring-offset-card ring-1 ring-offset-2"
      : "";

  const showControls =
    attachmentEditingEnabled && (isHovered || isSelected || isResizing);
  const editorWidth = clampImageWidth(node.attrs.editorWidth);
  const imageWidth =
    draftWidth !== null ? `${draftWidth}px` : `${editorWidth}%`;

  return (
    <div
      ref={ref}
      {...htmlAttrs}
      // Pendant l'édition du schéma sur place, pas de glisser natif du nœud
      // (QA 0.10.0-9).
      {...(imageHidden ? { draggable: false } : {})}
      className={cn([
        "relative overflow-visible select-none [&_*::selection]:bg-transparent [&::selection]:bg-transparent",
        htmlAttrs.className,
      ])}
      onDragStart={(event) =>
        setDragThumbnail(event.dataTransfer, imageRef.current)
      }
    >
      <div
        ref={attachContainer}
        className={cn([
          "relative inline-block w-fit max-w-full overflow-visible",
          liveReady && ["rounded-md", ring],
        ])}
        style={{
          ...(imageWidth ? { width: imageWidth } : {}),
          ...(imageHidden ? { display: "none" } : {}),
        }}
        onMouseEnter={() => setIsHovered(true)}
        onDoubleClick={
          drawingSceneId && drawingEditing?.edit && !diagramSceneId
            ? () => handleDoubleClick()
            : diagramSceneId && drawingEditing?.Footer
              ? () => setDiagramEditRequest((n) => n + 1)
              : undefined
        }
        onMouseLeave={() => setIsHovered(false)}
      >
        <img
          ref={imageRef}
          src={shownSrc}
          alt={node.attrs.alt || ""}
          title={parseImageMetadata(node.attrs.title).title ?? undefined}
          className={cn([
            "prosemirror-image bg-card max-w-full rounded-md transition-[box-shadow,border-color] select-none",
            liveReady ? "invisible" : ring,
            "w-full",
          ])}
          // QA 0.10.0-5 : une classe `hidden` perd contre la règle
          // `.prosemirror-image { display: block }` de l'éditeur ; le style
          // en ligne l'emporte.
          style={alternate ? { display: "none" } : undefined}
          draggable={false}
        />
        {alternate ? (
          <div ref={alternateRef} contentEditable={false}>
            <ZoomableImage
              key={alternate.src}
              src={alternate.src}
              alt={alternate.alt}
            />
          </div>
        ) : diagramSceneId && drawingEditing?.Diagram ? (
          <drawingEditing.Diagram
            key={diagramSceneId}
            sceneId={diagramSceneId}
            onReady={setLiveReady}
          />
        ) : drawingSceneId && drawingEditing?.Live ? (
          <drawingEditing.Live
            key={drawingSceneId}
            sceneId={drawingSceneId}
            onReady={setLiveReady}
          />
        ) : null}
        {!alternate &&
        (drawingSceneId || diagramSceneId) &&
        drawingEditing?.Actions ? (
          <drawingEditing.Actions
            attrs={node.attrs}
            visible={isHovered || isSelected}
          />
        ) : null}
        {showControls && (
          <>
            <div
              aria-hidden="true"
              className="absolute top-0 right-0 h-full w-6"
            />
            <div
              aria-hidden="true"
              className="absolute top-0 left-0 h-full w-6"
            />
            <button
              type="button"
              aria-label={
                drawingEditing?.labels?.resizeLeft ?? "Resize image from left"
              }
              onPointerDown={(event) => handleResizeStart("left", event)}
              className="border-border bg-card/95 absolute top-1/2 left-1 flex h-14 w-4 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border shadow-sm backdrop-blur-sm"
            >
              <span className="bg-muted-foreground h-8 w-1 rounded-full" />
            </button>
            <button
              type="button"
              aria-label={
                drawingEditing?.labels?.resizeRight ?? "Resize image from right"
              }
              onPointerDown={(event) => handleResizeStart("right", event)}
              className="border-border bg-card/95 absolute top-1/2 right-1 flex h-14 w-4 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border shadow-sm backdrop-blur-sm"
            >
              <span className="bg-muted-foreground h-8 w-1 rounded-full" />
            </button>
          </>
        )}
      </div>
      {drawingEditing?.Footer ? (
        <div ref={footerRef} contentEditable={false}>
          <drawingEditing.Footer
            attrs={node.attrs}
            update={(attrs, options) => updateAttributes(attrs, options)}
            showAlternate={setAlternate}
            editRequest={diagramEditRequest}
            hideImage={setImageHidden}
          />
        </div>
      ) : drawingSceneId && drawingEditing?.caption ? (
        <div className="text-muted-foreground mt-1 text-xs">
          {drawingEditing.caption}
        </div>
      ) : null}
    </div>
  );
});
