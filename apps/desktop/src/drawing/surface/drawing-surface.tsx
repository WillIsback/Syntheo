// Surface de dessin d'une note (issue 755) : canvas, outils, encres,
// annuler et rétablir. Elle ne connaît ni la note ni les pièces jointes :
// elle rend la scène et son PNG à `onFinish`, ou abandonne par `onCancel`.
import { useLingui } from "@lingui/react/macro";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { createHistory } from "../sketch/history";
import { inkColor } from "../sketch/ink";
import { drawSketch, SKETCH_FONT, SKETCH_LINE_HEIGHT } from "../sketch/render";
import {
  type ArrowHeads,
  emptySketchScene,
  type SketchElement,
  type SketchInk,
  type SketchScene,
} from "../sketch/scene";
import {
  boundsOf,
  deleteElements,
  moveElements,
  pickElement,
  recolorElements,
  setArrowHeads,
  selectionBounds,
} from "../sketch/selection";
import {
  beginSelectDrag,
  endSelectDrag,
  previewSelectDrag,
  type SelectDrag,
} from "../sketch/selection-drag";
import { linkStructure } from "../sketch/structure";
import { beginGesture, type Gesture, type SketchTool } from "../sketch/tools";
import { exportSketchPng } from "./export-png";
import { createCanvasLayer, createLayeredPainter } from "./layered-painter";
import { selectionColors } from "./selection-colors";
import { DrawingToolbar } from "./toolbar";
import { useColorMode } from "./use-color-mode";

export const DEFAULT_SKETCH_WIDTH = 680;
export const DEFAULT_SKETCH_HEIGHT = 300;
const MIN_HEIGHT = 160;
const MAX_HEIGHT = 1600;
// Issue 989 : la poignée de coin règle aussi la largeur, jusqu'à celle de
// la note ; au clavier, par pas de 20 px.
const MIN_WIDTH = 320;
const MAX_WIDTH = 1600;
/**
 * Marge gardée à droite et en bas du dessin à la taille minimale (QA
 * 0.10.0-13) : la moitié extérieure du trait reste visible, et la poignée
 * (24 px, à 4 px du coin) ne couvre pas le coin d'une boîte.
 */
const EDGE_MARGIN = 30;
const RESIZE_STEP = 20;

/** `editId` : texte existant modifié (double clic de l'outil Sélection). */
type TextDraft = {
  x: number;
  y: number;
  value: string;
  editId?: string;
  /** Encre de l'élément modifié ; absente : l'encre de dessin. */
  ink?: SketchInk;
};

/**
 * Décalage vertical du champ de saisie sur le texte rendu (QA 0.10.0-22,
 * D-W1). Le canvas écrit chaque ligne 2 px sous `y`, ligne de base « top » ;
 * sa ligne de base alphabétique tombe à 2 + ascent − topAscent. Le champ
 * centre la police dans sa ligne (20 px) : ligne de base à
 * (20 − ascent − descent) / 2 + ascent. Métriques de la police dans le
 * moteur qui l'affiche : WebKitGTK et WebView2 n'ont pas le même « top ».
 */
export function textEditOffset(m: {
  /** fontBoundingBoxAscent mesuré avec textBaseline « top ». */
  topAscent: number;
  /** fontBoundingBoxAscent et Descent avec textBaseline « alphabetic ». */
  ascent: number;
  descent: number;
}): number {
  return Math.round(
    2 - m.topAscent - (SKETCH_LINE_HEIGHT - m.ascent - m.descent) / 2,
  );
}

/** Sans métriques de police (moteur ancien) : la mesure de WebKitGTK. */
export const TEXT_EDIT_FALLBACK = 3;

function measureTextEditOffset(): number {
  const ctx = measureContext();
  if (!ctx) return TEXT_EDIT_FALLBACK;
  ctx.font = SKETCH_FONT;
  ctx.textBaseline = "top";
  const topAscent = ctx.measureText("H").fontBoundingBoxAscent;
  ctx.textBaseline = "alphabetic";
  const metrics = ctx.measureText("H");
  const m = {
    topAscent,
    ascent: metrics.fontBoundingBoxAscent,
    descent: metrics.fontBoundingBoxDescent,
  };
  return Object.values(m).every(Number.isFinite)
    ? textEditOffset(m)
    : TEXT_EDIT_FALLBACK;
}

/** Contexte de mesure de la police du croquis (pas de cache : léger). */
function measureContext(): CanvasRenderingContext2D | null {
  return document.createElement("canvas").getContext("2d");
}
/** Largeur de la plus longue ligne, dans la police du croquis. */
function textWidth(value: string): number {
  const measureCtx = measureContext();
  if (measureCtx) measureCtx.font = SKETCH_FONT;
  return Math.max(
    0,
    ...value
      .split("\n")
      .map((line) => measureCtx?.measureText(line).width ?? line.length * 9),
  );
}

const NOTHING: ReadonlySet<string> = new Set();

/**
 * Largeur du contenu de la note autour du cadre : clientWidth compte son
 * remplissage, que le CSS retire au cadre (QA 0.10.0-13). 0 : inconnue.
 */
function noteContentWidth(root: HTMLElement | null): number {
  const parent = root?.parentElement;
  if (!parent) return 0;
  const style = getComputedStyle(parent);
  return (
    parent.clientWidth -
    (parseFloat(style.paddingLeft) || 0) -
    (parseFloat(style.paddingRight) || 0)
  );
}

export function DrawingSurface({
  initialScene,
  onFinish,
  onCancel,
  escapeFinishes = true,
  cancelable = false,
}: {
  initialScene: SketchScene | null;
  onFinish: (result: { scene: SketchScene; png: Uint8Array }) => void;
  onCancel: () => void;
  /**
   * Échap sans sélection vaut « Terminer » (Mes notes). À false (croquis
   * repris depuis la synthèse, décision de William, QA 0.10.0-4), il ne fait
   * rien : on sort par Terminer ou Annuler. Échap reste consommé.
   */
  escapeFinishes?: boolean;
  /** Bouton « Annuler » : quitter sans enregistrer (croquis de la synthèse). */
  cancelable?: boolean;
}) {
  const { t } = useLingui();
  const mode = useColorMode();
  const [width, setWidth] = useState(
    initialScene?.width ?? DEFAULT_SKETCH_WIDTH,
  );
  const [height, setHeight] = useState(
    initialScene?.height ?? DEFAULT_SKETCH_HEIGHT,
  );
  const historyRef = useRef(createHistory(initialScene?.elements ?? []));
  const [elements, setElements] = useState<SketchElement[]>(
    () => initialScene?.elements ?? [],
  );
  // Un croquis rouvert s'ouvre sur la Sélection (alpha 0.10.0-3).
  const [tool, setTool] = useState<SketchTool>(() =>
    initialScene?.elements.length ? "select" : "pen",
  );
  const [ink, setInk] = useState<SketchInk>("green");
  // Issue 990 : pointes du prochain tracé, et celles de la flèche
  // sélectionnée (null : aucune flèche sélectionnée).
  const [arrowHeads, setArrowHeadsChoice] = useState<ArrowHeads>("end");
  const [selectedHeads, setSelectedHeads] = useState<ArrowHeads | null>(null);
  // Encre de la sélection (QA 0.10.0-19) : null si mêlée, undefined sans
  // sélection. La barre la montre à la place de l'encre de dessin.
  const [selectedInk, setSelectedInk] = useState<SketchInk | null>();
  const [text, setText] = useState<TextDraft | null>(null);
  // Mesuré à l'ouverture du champ, police chargée (QA 0.10.0-22, D-W1).
  const editing = text !== null;
  const editOffset = useMemo(
    () => (editing ? measureTextEditOffset() : 0),
    [editing],
  );
  // Texte en modification : sans cadre de sélection (QA 0.10.0-22, D-F).
  const editingRef = useRef<string | undefined>(undefined);
  editingRef.current = text?.editId;
  const [flags, setFlags] = useState({ canUndo: false, canRedo: false });
  const gestureRef = useRef<Gesture | null>(null);
  // Outil Sélection (spec § 11.2) : éléments choisis, geste en cours, et
  // éléments sortis de la couche fixe pendant un glisser.
  const selectedRef = useRef<Set<string>>(new Set());
  const selectDragRef = useRef<{
    drag: SelectDrag;
    p: { x: number; y: number };
    shift: boolean;
  } | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(NOTHING);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // QA 0.10.0-14 (D2) : un cadre neuf ne dépasse pas le contenu de la note
  // (674 px pendant l'écoute) ; sinon le canvas est réduit par le CSS et
  // les coordonnées de la scène deviennent fractionnaires. Un croquis
  // existant garde sa largeur : ses éléments ont leurs coordonnées.
  const fresh = useRef(!initialScene);
  useLayoutEffect(() => {
    if (!fresh.current) return;
    fresh.current = false;
    const note = noteContentWidth(rootRef.current);
    if (note > 0) {
      setWidth((w) => Math.min(w, Math.max(MIN_WIDTH, Math.floor(note - 2))));
    }
  }, []);
  const finishingRef = useRef(false);
  const nextId = useRef(0);

  const newId = useCallback(() => {
    const taken = new Set(historyRef.current.current().map((e) => e.id));
    let id: string;
    do id = `e${++nextId.current}`;
    while (taken.has(id));
    return id;
  }, []);

  const syncFlags = useCallback(() => {
    const history = historyRef.current;
    setFlags({ canUndo: history.canUndo(), canRedo: history.canRedo() });
  }, []);

  const commit = useCallback(
    (next: SketchElement[]) => {
      historyRef.current.push(next);
      syncFlags();
      setElements(next);
    },
    [syncFlags],
  );

  // Rendu en deux couches, une image au plus par trame (issue 965).
  const painterRef = useRef<ReturnType<typeof createLayeredPainter>>(null);
  painterRef.current ??= createLayeredPainter({
    createLayer: createCanvasLayer,
    draw: drawSketch,
  });
  const {
    line: highlightColor,
    gap: highlightGap,
    handleFill,
  } = selectionColors("cha", mode);
  const readOverlay = useCallback(() => {
    const gesture = gestureRef.current;
    const current = historyRef.current.current();
    const select = selectDragRef.current;
    const preview = select
      ? previewSelectDrag(current, select.drag, select.p, select.shift)
      : null;
    const extra = preview?.extra ?? [];
    const editing = editingRef.current;
    const selected = editing
      ? new Set([...selectedRef.current].filter((id) => id !== editing))
      : selectedRef.current;
    const shown = extra.length
      ? current.map((e) => extra.find((x) => x.id === e.id) ?? e)
      : current;
    // QA 0.10.0-21 (D-B bis) : une flèche ou un trait seul n'a pas de cadre
    // pointillé, qui rayait son libellé ; halo et poignées suffisent.
    const lone =
      selected.size === 1 &&
      shown.some(
        (e) =>
          selected.has(e.id) && (e.type === "arrow" || e.type === "stroke"),
      );
    const box =
      selected.size && !lone ? selectionBounds(shown, selected) : null;
    const single =
      selected.size === 1
        ? shown.find(
            (e) =>
              selected.has(e.id) && (e.type === "rect" || e.type === "ellipse"),
          )
        : undefined;
    const marquee = preview?.marquee;
    // QA 0.10.0-17 (D-C3) : une flèche ou un trait sélectionné, sans
    // glisser en cours, prend le halo de surbrillance, et une flèche une
    // poignée à chaque bout : son cadre pointillé est trop plat pour se voir.
    const lines = extra.length
      ? []
      : shown.filter(
          (e) =>
            selected.has(e.id) && (e.type === "arrow" || e.type === "stroke"),
        );
    const highlight = gesture?.highlight();
    return {
      draft: gesture?.draft() ?? null,
      highlight: lines.length
        ? new Set([...(highlight ?? []), ...lines.map((e) => e.id)])
        : highlight,
      highlightColor,
      highlightGap,
      extra,
      decorate:
        box || marquee || lines.length
          ? (ctx: CanvasRenderingContext2D) => {
              ctx.save();
              ctx.strokeStyle = highlightColor;
              ctx.fillStyle = highlightColor;
              // QA 0.10.0-20 (D-A) : 2 px sur coordonnées entières, deux
              // rangées pleines ; 1 px se fondait à moins de 3:1.
              ctx.lineWidth = 2;
              ctx.setLineDash([4, 3]);
              if (box) {
                // Écarté du bord : une boîte verte ne le cache plus.
                const pad = 4;
                ctx.strokeRect(
                  box.x - pad,
                  box.y - pad,
                  box.w + pad * 2,
                  box.h + pad * 2,
                );
              }
              // Poignée : remplie du fond, bordée de la couleur du halo, pour
              // se détacher du halo (QA 0.10.0-18, D-C3 bis).
              const handle = (x: number, y: number, size: number) => {
                ctx.fillStyle = handleFill;
                ctx.fillRect(x - size / 2, y - size / 2, size, size);
                ctx.lineWidth = 1.5;
                ctx.strokeRect(x - size / 2, y - size / 2, size, size);
              };
              ctx.setLineDash([]);
              if (single && box) {
                for (const [x, y] of [
                  [box.x - 4, box.y - 4],
                  [box.x + box.w + 4, box.y - 4],
                  [box.x - 4, box.y + box.h + 4],
                  [box.x + box.w + 4, box.y + box.h + 4],
                ] as const) {
                  handle(x, y, 7);
                }
              }
              for (const e of lines) {
                if (e.type !== "arrow") continue;
                handle(e.x1, e.y1, 9);
                handle(e.x2, e.y2, 9);
              }
              ctx.fillStyle = highlightColor;
              ctx.lineWidth = 2;
              if (marquee) {
                ctx.setLineDash([4, 3]);
                ctx.strokeRect(marquee.x, marquee.y, marquee.w, marquee.h);
                ctx.globalAlpha = 0.08;
                ctx.fillRect(marquee.x, marquee.y, marquee.w, marquee.h);
              }
              ctx.restore();
            }
          : undefined,
    };
  }, [handleFill, highlightColor, highlightGap]);
  const paint = useCallback(
    () => painterRef.current!.schedule(readOverlay),
    [readOverlay],
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    painterRef.current!.setScene({
      ctx,
      width,
      height,
      ratio,
      elements,
      mode,
      // Le texte en cours de modification est caché sous sa saisie.
      exclude: text?.editId ? new Set([...hidden, text.editId]) : hidden,
    });
    painterRef.current!.paintNow(readOverlay);
  }, [elements, height, hidden, mode, readOverlay, text?.editId, width]);

  const select = useCallback(
    (ids: Set<string>) => {
      selectedRef.current = ids;
      const arrow = historyRef.current
        .current()
        .find((e) => e.type === "arrow" && ids.has(e.id));
      setSelectedHeads(arrow?.type === "arrow" ? (arrow.heads ?? "end") : null);
      const inks = new Set(
        historyRef.current
          .current()
          .filter((e) => ids.has(e.id))
          .map((e) => e.ink),
      );
      setSelectedInk(
        inks.size === 0 ? undefined : inks.size === 1 ? [...inks][0]! : null,
      );
      paint();
    },
    [paint],
  );

  const finish = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    const current = historyRef.current.current();
    if (current.length === 0) {
      onCancel();
      return;
    }
    const scene: SketchScene = {
      ...emptySketchScene(width, height),
      elements: linkStructure(current),
      // QA 0.10.0-16 (C1) : les ajouts refusés restent refusés, même quand
      // le croquis est enregistré depuis « Mes notes ».
      ...(initialScene?.declined?.length
        ? { declined: initialScene.declined }
        : {}),
    };
    try {
      onFinish({ scene, png: await exportSketchPng(scene) });
    } catch (error) {
      finishingRef.current = false;
      console.error("[drawing] export failed", error);
    }
  }, [height, initialScene, onCancel, onFinish, width]);

  // Un clic hors du cadre termine le dessin (spec § 2.1).
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) void finish();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [finish]);

  // QA 0.10.0-5 (D-a) : le champ de texte retiré (Échap, Entrée), le focus
  // tombait sur la page ; un second Échap quittait alors la note. Il revient
  // au cadre, sauf s'il est déjà parti ailleurs (clic hors du cadre).
  const hadText = useRef(false);
  useEffect(() => {
    if (text) {
      hadText.current = true;
      return;
    }
    if (!hadText.current) return;
    hadText.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) {
      rootRef.current?.focus({ preventScroll: true });
    }
  }, [text]);

  // Ouvert par la capsule ou Ctrl Maj D : le cadre vient sous les yeux.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    rootRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const point = (event: PointerEvent | ReactPointerEvent | ReactMouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    // QA 0.10.0-15 : WebKit arrondit au 1/64 la hauteur tirée de
    // l'aspect-ratio (299,984375 pour 300) ; à moins d'un demi-pixel de la
    // taille interne, l'échelle vaut 1 et les points restent entiers.
    const kx = Math.abs(rect.width - width) < 0.5 ? 1 : width / rect.width;
    const ky = Math.abs(rect.height - height) < 0.5 ? 1 : height / rect.height;
    return {
      x: (event.clientX - rect.left) * kx,
      y: (event.clientY - rect.top) * ky,
      pressure:
        "pointerType" in event && event.pointerType === "pen"
          ? event.pressure
          : undefined,
      shift: event.shiftKey,
    };
  };

  const commitText = useCallback(() => {
    if (!text) return;
    setText(null);
    const value = text.value.trim();
    const current = historyRef.current.current();
    const edited = text.editId
      ? current.find((e) => e.id === text.editId)
      : undefined;
    if (edited && !value) {
      commit(deleteElements(current, new Set([edited.id])));
      select(new Set());
      return;
    }
    if (!value) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) ctx.font = SKETCH_FONT;
    // Issue 991 : le cadre du texte couvre sa plus longue ligne écrite.
    const lines = value.split("\n");
    const w = Math.max(
      ...lines.map((line) => ctx?.measureText(line).width ?? line.length * 8),
    );
    const h = lines.length * SKETCH_LINE_HEIGHT;
    if (edited?.type === "text") {
      if (edited.text === value) return;
      commit(
        linkStructure(
          current.map((e) =>
            e.id === edited.id
              ? { ...edited, w, h, text: value.slice(0, 200) }
              : e,
          ),
        ),
      );
      return;
    }
    const element: SketchElement = {
      id: newId(),
      type: "text",
      ink,
      x: text.x,
      y: text.y,
      w,
      h,
      text: value.slice(0, 200),
    };
    commit(linkStructure([...current, element]));
  }, [commit, ink, newId, select, text]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (text) commitText();
    const p = point(event);
    if (tool === "text") {
      setText({ x: p.x, y: p.y - SKETCH_LINE_HEIGHT / 2, value: "" });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "select") {
      const begun = beginSelectDrag(
        historyRef.current.current(),
        selectedRef.current,
        p,
        Boolean(p.shift),
      );
      selectDragRef.current = begun.drag
        ? { drag: begun.drag, p, shift: Boolean(p.shift) }
        : null;
      select(begun.selected);
      return;
    }
    gestureRef.current = beginGesture(
      {
        tool,
        ink,
        elements: historyRef.current.current(),
        newId,
        arrowHeads,
      },
      p,
    );
    paint();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const selecting = selectDragRef.current;
    if (selecting) {
      const p = point(event);
      selecting.p = p;
      selecting.shift = Boolean(p.shift);
      if (hidden.size === 0 && selecting.drag.kind !== "marquee") {
        const preview = previewSelectDrag(
          historyRef.current.current(),
          selecting.drag,
          p,
          selecting.shift,
        );
        // Une seule fois par geste : la couche fixe est redessinée sans eux.
        if (preview.hidden.size) setHidden(preview.hidden);
      }
      paint();
      return;
    }
    const gesture = gestureRef.current;
    if (!gesture) return;
    const native = event.nativeEvent;
    const samples = native.getCoalescedEvents?.() ?? [native];
    for (const sample of samples.length ? samples : [native]) {
      gesture.move(point(sample));
    }
    paint();
  };

  const onPointerUp = () => {
    const selecting = selectDragRef.current;
    if (selecting) {
      selectDragRef.current = null;
      const end = endSelectDrag(
        historyRef.current.current(),
        selecting.drag,
        selecting.p,
        selecting.shift,
        selectedRef.current,
      );
      setHidden(NOTHING);
      if (end.elements) commit(end.elements);
      select(end.selected);
      return;
    }
    const gesture = gestureRef.current;
    gestureRef.current = null;
    const next = gesture?.end();
    if (next) commit(next);
    else paint();
  };

  const keepSelectionIn = (next: SketchElement[]) => {
    const ids = new Set(next.map((e) => e.id));
    select(new Set([...selectedRef.current].filter((id) => ids.has(id))));
  };
  const undo = () => {
    const next = historyRef.current.undo();
    setElements(next);
    syncFlags();
    keepSelectionIn(next);
  };
  const redo = () => {
    const next = historyRef.current.redo();
    setElements(next);
    syncFlags();
    keepSelectionIn(next);
  };

  const changeTool = (next: SketchTool) => {
    if (text) commitText();
    if (next !== "select") select(new Set());
    setTool(next);
  };

  const changeArrowHeads = (next: ArrowHeads) => {
    setArrowHeadsChoice(next);
    const selected = selectedRef.current;
    if (tool === "select" && selected.size && selectedHeads) {
      commit(setArrowHeads(historyRef.current.current(), selected, next));
      setSelectedHeads(next);
    }
  };

  const changeInk = (next: SketchInk) => {
    setInk(next);
    const selected = selectedRef.current;
    if (tool === "select" && selected.size) {
      commit(recolorElements(historyRef.current.current(), selected, next));
      setSelectedInk(next);
    }
  };

  // Double clic de la Sélection : modifier un texte, ou écrire dans une forme.
  const onDoubleClick = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (tool !== "select") return;
    const current = historyRef.current.current();
    const picked = pickElement(current, point(event));
    if (!picked) return;
    const inside =
      picked.type === "rect" || picked.type === "ellipse"
        ? current.find((e) => e.type === "text" && e.in === picked.id)
        : undefined;
    const target = picked.type === "text" ? picked : inside;
    if (target?.type === "text") {
      setText({
        x: target.x,
        y: target.y,
        value: target.text,
        editId: target.id,
        ink: target.ink,
      });
      return;
    }
    if (picked.type === "rect" || picked.type === "ellipse") {
      setText({
        x: picked.x + picked.w / 2 - 40,
        y: picked.y + picked.h / 2 - SKETCH_LINE_HEIGHT / 2,
        value: "",
      });
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    ) {
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const selected = selectedRef.current;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (!mod && key === "v") {
      event.preventDefault();
      changeTool("select");
    } else if (
      tool === "select" &&
      selected.size &&
      (event.key === "Delete" || event.key === "Backspace")
    ) {
      event.preventDefault();
      commit(deleteElements(historyRef.current.current(), selected));
      select(new Set());
    } else if (tool === "select" && selected.size && arrows[event.key]) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const [dx, dy] = arrows[event.key]!;
      commit(
        moveElements(
          historyRef.current.current(),
          selected,
          dx * step,
          dy * step,
        ),
      );
    } else if (event.key === "Escape" && selected.size) {
      event.preventDefault();
      select(new Set());
    } else if (mod && key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (mod && key === "y") {
      event.preventDefault();
      redo();
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (escapeFinishes) void finish();
    }
    // Rien ne remonte à l'éditeur pendant le dessin.
    event.stopPropagation();
  };

  // Taille bornée : jamais plus large que la note, jamais assez petite
  // pour rogner le dessin, qui garde ses coordonnées (issue 989).
  const resizeTo = (w: number, h: number) => {
    const ends = historyRef.current
      .current()
      .map(boundsOf)
      .reduce(
        (acc, b) => ({
          right: Math.max(acc.right, b.x + b.w),
          bottom: Math.max(acc.bottom, b.y + b.h),
        }),
        { right: 0, bottom: 0 },
      );
    const note = noteContentWidth(rootRef.current);
    const maxWidth = Math.max(
      width,
      note > 0 ? Math.min(MAX_WIDTH, note - 2) : MAX_WIDTH,
    );
    const minWidth = Math.min(
      maxWidth,
      Math.max(MIN_WIDTH, Math.ceil(ends.right) + EDGE_MARGIN),
    );
    const minHeight = Math.min(
      MAX_HEIGHT,
      Math.max(MIN_HEIGHT, Math.ceil(ends.bottom) + EDGE_MARGIN),
    );
    setWidth(Math.round(Math.max(minWidth, Math.min(maxWidth, w))));
    setHeight(Math.round(Math.max(minHeight, Math.min(MAX_HEIGHT, h))));
  };

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = width;
    const startHeight = height;
    const move = (e: PointerEvent) =>
      resizeTo(
        startWidth + e.clientX - startX,
        startHeight + e.clientY - startY,
      );
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const resizeByKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const steps: Record<string, [number, number]> = {
      ArrowRight: [RESIZE_STEP, 0],
      ArrowLeft: [-RESIZE_STEP, 0],
      ArrowDown: [0, RESIZE_STEP],
      ArrowUp: [0, -RESIZE_STEP],
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    resizeTo(width + step[0], height + step[1]);
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      contentEditable={false}
      data-escape-consumer
      onKeyDown={onKeyDown}
      data-drawing-surface=""
      aria-label={t`Drawing`}
      className="border-border bg-card my-2 flex w-full max-w-full flex-col overflow-hidden rounded-lg border outline-none"
      // Bordure comprise : la zone de dessin ne dépasse jamais sa taille.
      style={{ maxWidth: width + 2 }}
    >
      <DrawingToolbar
        tool={tool}
        ink={tool === "select" && selectedInk !== undefined ? selectedInk : ink}
        mode={mode}
        canUndo={flags.canUndo}
        canRedo={flags.canRedo}
        onTool={changeTool}
        onInk={changeInk}
        arrowHeads={
          tool === "select" && selectedHeads ? selectedHeads : arrowHeads
        }
        onArrowHeads={changeArrowHeads}
        showArrowHeads={tool === "select" && selectedHeads !== null}
        onUndo={undo}
        onRedo={redo}
        onFinish={() => void finish()}
        {...(cancelable ? { onCancel } : {})}
      />
      {/* QA 0.10.0-6 (G1010) : la barre a sa bande au-dessus ; aucun point
          de la scène n'est sous elle (ajout, départ d'un tracé). */}
      <div
        className="relative w-full"
        style={{ aspectRatio: `${width} / ${height}` }}
      >
        <canvas
          ref={canvasRef}
          className="block size-full touch-none"
          style={{
            cursor:
              tool === "text"
                ? "text"
                : tool === "select"
                  ? "default"
                  : "crosshair",
            // Fond à points de 20 px, à l'écran seulement (spec § 2.1).
            backgroundImage:
              "radial-gradient(hsl(var(--border)) 1.2px, transparent 1.2px)",
            backgroundSize: `${(20 / width) * 100}% ${(20 / height) * 100}%`,
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
        />
        {text && (
          <>
            <textarea
              autoFocus
              // QA 0.10.0-21 (D-E) : curseur en fin de texte (WebKitGTK le
              // met au début).
              ref={(input) => {
                if (input && input.dataset.placed !== "1") {
                  input.dataset.placed = "1";
                  input.setSelectionRange(
                    input.value.length,
                    input.value.length,
                  );
                }
              }}
              aria-label={t`Text`}
              value={text.value}
              maxLength={200}
              rows={Math.max(1, text.value.split("\n").length)}
              onChange={(e) => setText({ ...text, value: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                // Issue 991 : Entrée passe à la ligne, Ctrl+Entrée valide.
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  commitText();
                }
                if (e.key === "Escape") {
                  // QA 0.10.0-4 : Échap consommé ici (defaultPrevented), sinon le
                  // raccourci global, écouté sur window, quitte la note.
                  e.preventDefault();
                  setText(null);
                }
              }}
              onBlur={commitText}
              className="absolute resize-none overflow-hidden bg-transparent outline-none"
              style={{
                color: inkColor(text.ink ?? ink, mode),
                caretColor: inkColor(text.ink ?? ink, mode),
                left: `${(text.x / width) * 100}%`,
                top: `${((text.y + editOffset) / height) * 100}%`,
                // Le champ suit la saisie, mesurée dans la police du croquis.
                width: Math.ceil(textWidth(text.value)) + 12,
                font: SKETCH_FONT,
                lineHeight: `${SKETCH_LINE_HEIGHT}px`,
                minWidth: 80,
              }}
            />
            <p
              aria-hidden
              className="text-muted-foreground pointer-events-none absolute bottom-2 left-2 text-xs"
            >
              {t`Enter: new line · Ctrl+Enter or click outside: confirm`}
            </p>
          </>
        )}
        <button
          type="button"
          aria-label={t`Resize drawing`}
          title={t`Resize drawing`}
          onPointerDown={startResize}
          onKeyDown={resizeByKey}
          className="bg-muted border-input text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute right-1 bottom-1 flex size-6 cursor-nwse-resize items-center justify-center rounded-md border outline-none focus-visible:ring-2"
        >
          <svg
            aria-hidden
            viewBox="0 0 12 12"
            className="size-3"
            stroke="currentColor"
            strokeWidth={1.4}
          >
            <line x1={3} y1={11} x2={11} y2={3} />
            <line x1={7} y1={11} x2={11} y2={7} />
          </svg>
        </button>
      </div>
    </div>
  );
}
