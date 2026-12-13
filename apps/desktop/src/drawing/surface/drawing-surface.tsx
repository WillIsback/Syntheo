// Surface de dessin d'une note (issue 755) : canvas, outils, encres,
// annuler et rétablir. Elle ne connaît ni la note ni les pièces jointes :
// elle rend la scène et son PNG à `onFinish`, ou abandonne par `onCancel`.
import { useLingui } from "@lingui/react/macro";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { DesignPalettes } from "@syntheo/design-system";

import { createHistory } from "../sketch/history";
import { drawSketch, SKETCH_FONT, SKETCH_LINE_HEIGHT } from "../sketch/render";
import {
  emptySketchScene,
  type SketchElement,
  type SketchInk,
  type SketchScene,
} from "../sketch/scene";
import { linkStructure } from "../sketch/structure";
import { beginGesture, type Gesture, type SketchTool } from "../sketch/tools";
import { exportSketchPng } from "./export-png";
import { createCanvasLayer, createLayeredPainter } from "./layered-painter";
import { DrawingToolbar } from "./toolbar";
import { useColorMode } from "./use-color-mode";

export const DEFAULT_SKETCH_WIDTH = 680;
export const DEFAULT_SKETCH_HEIGHT = 300;
const MIN_HEIGHT = 160;
const MAX_HEIGHT = 1600;

type TextDraft = { x: number; y: number; value: string };

export function DrawingSurface({
  initialScene,
  onFinish,
  onCancel,
}: {
  initialScene: SketchScene | null;
  onFinish: (result: { scene: SketchScene; png: Uint8Array }) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const mode = useColorMode();
  const width = initialScene?.width ?? DEFAULT_SKETCH_WIDTH;
  const [height, setHeight] = useState(
    initialScene?.height ?? DEFAULT_SKETCH_HEIGHT,
  );
  const historyRef = useRef(createHistory(initialScene?.elements ?? []));
  const [elements, setElements] = useState<SketchElement[]>(
    () => initialScene?.elements ?? [],
  );
  const [tool, setTool] = useState<SketchTool>("pen");
  const [ink, setInk] = useState<SketchInk>("green");
  const [text, setText] = useState<TextDraft | null>(null);
  const [flags, setFlags] = useState({ canUndo: false, canRedo: false });
  const gestureRef = useRef<Gesture | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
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
  const highlightColor = DesignPalettes.cha[mode].accent;
  const readOverlay = useCallback(() => {
    const gesture = gestureRef.current;
    return {
      draft: gesture?.draft() ?? null,
      highlight: gesture?.highlight(),
      highlightColor,
    };
  }, [highlightColor]);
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
    painterRef.current!.setScene({ ctx, width, height, ratio, elements, mode });
    painterRef.current!.paintNow(readOverlay);
  }, [elements, height, mode, readOverlay, width]);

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
    };
    try {
      onFinish({ scene, png: await exportSketchPng(scene) });
    } catch (error) {
      finishingRef.current = false;
      console.error("[drawing] export failed", error);
    }
  }, [height, onCancel, onFinish, width]);

  // Un clic hors du cadre termine le dessin (spec § 2.1).
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) void finish();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [finish]);

  // Ouvert par la capsule ou Ctrl Maj D : le cadre vient sous les yeux.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    rootRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const point = (event: PointerEvent | ReactPointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * width) / rect.width,
      y: ((event.clientY - rect.top) * height) / rect.height,
      pressure: event.pointerType === "pen" ? event.pressure : undefined,
      shift: event.shiftKey,
    };
  };

  const commitText = useCallback(() => {
    if (!text) return;
    setText(null);
    const value = text.value.trim();
    if (!value) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) ctx.font = SKETCH_FONT;
    const w = ctx?.measureText(value).width ?? value.length * 8;
    const element: SketchElement = {
      id: newId(),
      type: "text",
      ink,
      x: text.x,
      y: text.y,
      w,
      h: SKETCH_LINE_HEIGHT,
      text: value.slice(0, 200),
    };
    commit(linkStructure([...historyRef.current.current(), element]));
  }, [commit, ink, newId, text]);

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
    gestureRef.current = beginGesture(
      { tool, ink, elements: historyRef.current.current(), newId },
      p,
    );
    paint();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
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
    const gesture = gestureRef.current;
    gestureRef.current = null;
    const next = gesture?.end();
    if (next) commit(next);
    else paint();
  };

  const undo = () => {
    setElements(historyRef.current.undo());
    syncFlags();
  };
  const redo = () => {
    setElements(historyRef.current.redo());
    syncFlags();
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.target instanceof HTMLInputElement) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (mod && key === "y") {
      event.preventDefault();
      redo();
    } else if (event.key === "Escape") {
      event.preventDefault();
      void finish();
    }
    // Rien ne remonte à l'éditeur pendant le dessin.
    event.stopPropagation();
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    const move = (e: PointerEvent) =>
      setHeight(
        Math.max(
          MIN_HEIGHT,
          Math.min(MAX_HEIGHT, startHeight + e.clientY - startY),
        ),
      );
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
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
      className="border-border bg-card relative my-2 w-full max-w-full overflow-hidden rounded-lg border outline-none"
      style={{ aspectRatio: `${width} / ${height}`, maxWidth: width }}
    >
      <DrawingToolbar
        tool={tool}
        ink={ink}
        mode={mode}
        canUndo={flags.canUndo}
        canRedo={flags.canRedo}
        onTool={(next) => {
          if (text) commitText();
          setTool(next);
        }}
        onInk={setInk}
        onUndo={undo}
        onRedo={redo}
        onFinish={() => void finish()}
      />
      <canvas
        ref={canvasRef}
        className="block size-full touch-none"
        style={{
          cursor: tool === "text" ? "text" : "crosshair",
          // Fond à points de 20 px, à l'écran seulement (spec § 2.1).
          backgroundImage:
            "radial-gradient(hsl(var(--border)) 1.2px, transparent 1.2px)",
          backgroundSize: `${(20 / width) * 100}% ${(20 / height) * 100}%`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      {text && (
        <input
          autoFocus
          aria-label={t`Text`}
          value={text.value}
          maxLength={200}
          onChange={(e) => setText({ ...text, value: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commitText();
            if (e.key === "Escape") setText(null);
          }}
          onBlur={commitText}
          className="text-foreground absolute bg-transparent outline-none"
          style={{
            left: `${(text.x / width) * 100}%`,
            top: `${(text.y / height) * 100}%`,
            font: SKETCH_FONT,
            minWidth: 80,
          }}
        />
      )}
      <div
        role="separator"
        aria-label={t`Resize drawing`}
        onPointerDown={startResize}
        className="bg-border hover:bg-muted-foreground absolute bottom-1 left-1/2 h-1 w-10 -translate-x-1/2 cursor-ns-resize rounded-full"
      />
    </div>
  );
}
