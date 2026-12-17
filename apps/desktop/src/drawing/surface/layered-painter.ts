import type { SketchMode } from "../sketch/ink";
// Rendu du cadre de dessin en deux couches (issue 965) : les traits terminés
// sont dessinés une fois sur une couche fixe, hors écran ; à chaque image,
// une seule fois quel que soit le nombre de mouvements du pointeur, la
// couche est recopiée et seul le geste en cours (trait, forme, surbrillance
// de la gomme ou de l'accroche) est dessiné par-dessus.
//
// Avant : tout le croquis était redessiné à chaque mouvement, contours
// recalculés. Mesuré en rendu logiciel, processeur ralenti ×4 (portable
// chargé par une capture) : 13 à 53 ms par image selon la taille du croquis,
// au-delà des 16,7 ms d'une image. En deux couches : 2 à 3 ms.
import type { drawSketch as DrawSketch } from "../sketch/render";
import type { SketchElement } from "../sketch/scene";

type Layer = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

export type PainterScene = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  ratio: number;
  elements: readonly SketchElement[];
  mode: SketchMode;
  /** Éléments sortis de la couche fixe pendant un glisser (Sélection). */
  exclude?: ReadonlySet<string>;
};

export type PainterOverlay = {
  draft?: SketchElement | null;
  highlight?: ReadonlySet<string>;
  highlightColor?: string;
  highlightGap?: string;
  /** Éléments dessinés par-dessus la couche (aperçu d'un déplacement). */
  extra?: readonly SketchElement[];
  /** Décor dessiné en dernier, en coordonnées du croquis (sélection). */
  decorate?: (ctx: CanvasRenderingContext2D) => void;
};

export function createLayeredPainter(deps: {
  createLayer: (width: number, height: number) => Layer | null;
  draw: typeof DrawSketch;
  requestFrame?: (callback: FrameRequestCallback) => unknown;
}) {
  const requestFrame =
    deps.requestFrame ??
    ((cb: FrameRequestCallback) => requestAnimationFrame(cb));
  let scene: PainterScene | null = null;
  let layer: Layer | null = null;
  let layerSize = "";
  let layerDirty = true;
  // Libellés tenus hors de la couche, repeints au-dessus (QA 0.10.0-22) :
  // peints une seule fois.
  let layerSkip = "";
  let overlay: () => PainterOverlay = () => ({});
  let pending = false;

  function paintLayer(current: PainterScene) {
    const w = Math.round(current.width * current.ratio);
    const h = Math.round(current.height * current.ratio);
    const size = `${w}x${h}`;
    if (!layer || layerSize !== size) {
      layer = deps.createLayer(w, h);
      layerSize = size;
    }
    if (!layer) return;
    layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    layer.ctx.clearRect(0, 0, w, h);
    layer.ctx.setTransform(current.ratio, 0, 0, current.ratio, 0, 0);
    const exclude = current.exclude;
    const skip = new Set(layerSkip ? layerSkip.split("\n") : []);
    deps.draw(
      layer.ctx,
      exclude?.size || skip.size
        ? current.elements.filter((e) => !exclude?.has(e.id) && !skip.has(e.id))
        : current.elements,
      { mode: current.mode },
    );
    layerDirty = false;
  }

  function paint() {
    pending = false;
    const current = scene;
    if (!current) return;
    const { ctx, ratio } = current;
    const { draft, highlight, highlightColor, highlightGap, extra, decorate } =
      overlay();
    const lit = highlight?.size
      ? current.elements.filter((e) => highlight.has(e.id))
      : [];
    // QA 0.10.0-20 (D-B) : le texte rattaché à un élément visé (libellé
    // d'une flèche, texte d'une forme) est repeint après lui, au-dessus du
    // halo qui le recouvrait.
    const attached = new Set(
      lit.flatMap((e) => (e.type === "arrow" && e.label ? [e.label] : [])),
    );
    const labels = lit.length
      ? current.elements.filter(
          (e) =>
            e.type === "text" &&
            !highlight!.has(e.id) &&
            !current.exclude?.has(e.id) &&
            (attached.has(e.id) ||
              (e.in !== undefined && highlight!.has(e.in))),
        )
      : [];
    const skip = labels.map((e) => e.id).join("\n");
    if (skip !== layerSkip) {
      layerSkip = skip;
      layerDirty = true;
    }
    if (layerDirty) paintLayer(current);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(
      0,
      0,
      Math.round(current.width * ratio),
      Math.round(current.height * ratio),
    );
    if (layer) {
      ctx.drawImage(layer.canvas, 0, 0);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Avec un cadre, les libellés passent après lui, une seule fois.
    const above = [
      ...lit,
      ...(decorate ? [] : labels),
      ...(extra ?? []),
      ...(draft ? [draft] : []),
    ];
    // Sans couche (contexte indisponible) : tout le croquis sur l'écran.
    const drawn = layer
      ? above
      : [
          ...current.elements.filter(
            (e) => !current.exclude?.has(e.id) && !labels.includes(e),
          ),
          ...(decorate ? [] : labels),
          ...(extra ?? []),
          ...(draft ? [draft] : []),
        ];
    if (drawn.length) {
      deps.draw(ctx, drawn, {
        mode: current.mode,
        ...(highlight?.size
          ? {
              highlight,
              highlightColor,
              ...(highlightGap ? { highlightGap } : {}),
            }
          : {}),
      });
    }
    decorate?.(ctx);
    // QA 0.10.0-21 (D-B bis) : le cadre ne raye pas un libellé rattaché.
    if (decorate && labels.length) {
      deps.draw(ctx, labels, { mode: current.mode });
    }
  }

  return {
    /** Croquis terminé : la couche fixe sera redessinée à la prochaine image. */
    setScene(next: PainterScene) {
      scene = next;
      layerDirty = true;
    },
    /** Demande une image ; plusieurs demandes dans la même image n'en font qu'une. */
    schedule(read: () => PainterOverlay) {
      overlay = read;
      if (pending) return;
      pending = true;
      requestFrame(() => paint());
    },
    /** Image tout de suite (ouverture du cadre, changement de taille). */
    paintNow(read: () => PainterOverlay) {
      overlay = read;
      paint();
    },
  };
}

/** Couche hors écran du navigateur. */
export function createCanvasLayer(width: number, height: number): Layer | null {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  return ctx ? { canvas, ctx } : null;
}
