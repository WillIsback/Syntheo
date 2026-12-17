import { useLingui } from "@lingui/react/macro";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";

// Édition directe d'un schéma (issue 983, spec validée par William) : le
// schéma s'édite sur place, sans appel au modèle. Glisser déplace, double
// clic ou F2 renomme, Suppr supprime, Tab passe d'un élément à l'autre.
// Échap ne termine pas : on sort par « Terminer » ou « Annuler ».
import {
  ArrowClockwise,
  ArrowCounterClockwise,
} from "@syntheo/ui/components/icons";

import { diagramColors } from "../diagram/colors";
import { drawScene } from "../diagram/draw-scene";
import type { EditTarget, SceneEdits } from "../diagram/edit-scene";
import {
  canRedo,
  canUndo,
  editReducer,
  hitTest,
  isDirty,
  nextInOrder,
  sameTarget,
  startEditing,
  targetBox,
} from "../diagram/edit-session";
import type { DiagramScene } from "../diagram/scene";
import type { LayoutOptions } from "../layout/common";
import { useColorMode } from "../surface/use-color-mode";
import type { DiagramFile } from "./diagram-file";
import { diagramLabels } from "./labels";

import { useConfigValue } from "~/shared/config";
import { normalizePalette } from "~/shared/theme/palette";

export type EditedDiagram = { scene: DiagramScene; edits: SceneEdits };

type Renaming = { target: EditTarget; label: string; sub: string | null };

/** Distance du pointeur avant qu'un appui devienne un glissé. */
const DRAG_THRESHOLD = 3;

/** Hauteur du formulaire de renommage, avec ou sans le détail (px). */
const RENAME_FORM = 36;
const RENAME_FORM_TALL = 64;

export function DiagramEditor({
  file,
  options,
  onFinish,
  onCancel,
}: {
  file: DiagramFile;
  /** Mesures de la police du schéma, pour retailler une boîte renommée. */
  options: LayoutOptions;
  onFinish: (edited: EditedDiagram) => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  const [state, dispatch] = useReducer(editReducer, undefined, () =>
    startEditing(file.scene, file.edits),
  );
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  // Renommage en cours, lu par la perte du focus et par « Terminer » ;
  // vidé à Échap avant que le focus ne quitte le champ.
  const renamingRef = useRef<Renaming | null>(null);
  renamingRef.current = renaming;
  const surfaceRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const mode = useColorMode();
  const palette = normalizePalette(useConfigValue("palette"));
  const press = useRef<{
    x: number;
    y: number;
    dragging: boolean;
  } | null>(null);
  const { scene } = state;
  const ratio = width > 0 ? width / scene.width : 1;

  useEffect(() => {
    surfaceRef.current?.focus();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(canvas.clientWidth));
    observer.observe(canvas);
    setWidth(canvas.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const shown = width > 0 ? width : scene.width;
    const scale = (shown / scene.width) * (window.devicePixelRatio || 1);
    canvas.width = Math.round(scene.width * scale);
    canvas.height = Math.round(scene.height * scale);
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, scene.width, scene.height);
    drawScene(ctx, scene, {
      style: file.look.style,
      colors: diagramColors(palette, mode),
      labelFont: file.look.labelFont,
      labels: diagramLabels(scene.type),
    });
  }, [scene, width, mode, palette, file.look]);

  // QA 0.10.0-12 (KO-2) : un renommage en cours est validé d'abord.
  const renameAction = (current: Renaming) =>
    ({
      type: "rename",
      target: current.target,
      label: current.label,
      ...(current.sub !== null ? { sub: current.sub } : {}),
      options,
    }) as const;

  const finish = () => {
    const pending = renamingRef.current;
    const final = pending ? editReducer(state, renameAction(pending)) : state;
    if (pending) {
      renamingRef.current = null;
      setRenaming(null);
    }
    if (!isDirty(final)) {
      onCancel();
      return;
    }
    onFinish({ scene: final.scene, edits: final.edits });
  };

  const openRename = (target: EditTarget) => {
    if (target.kind === "node") {
      const node = scene.nodes.find((n) => n.id === target.id);
      if (node) setRenaming({ target, label: node.label, sub: node.sub ?? "" });
    } else if (target.kind === "group") {
      const group = scene.groups.find((g) => g.id === target.id);
      if (group) setRenaming({ target, label: group.label, sub: null });
    } else {
      const link = scene.links.find(
        (l) => l.from === target.from && l.to === target.to,
      );
      if (link) setRenaming({ target, label: link.label ?? "", sub: null });
    }
  };

  // `refocus` : faux quand le focus part ailleurs (clic dans la note).
  const commitRename = (refocus = true) => {
    const current = renamingRef.current;
    if (!current) return;
    renamingRef.current = null;
    dispatch(renameAction(current));
    setRenaming(null);
    if (refocus) surfaceRef.current?.focus();
  };

  const cancelRename = () => {
    renamingRef.current = null;
    setRenaming(null);
    surfaceRef.current?.focus();
  };

  const toScene = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const k = scene.width / rect.width;
    return [
      (event.clientX - rect.left) * k,
      (event.clientY - rect.top) * k,
    ] as [number, number];
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // QA 0.10.0-9 (D1) : sans cela, l'appui lance le glisser natif du nœud
    // image de la note, et le pointerup n'arrive jamais.
    event.preventDefault();
    surfaceRef.current?.focus();
    if (renaming) {
      commitRename();
      return;
    }
    const point = toScene(event);
    if (!point) return;
    const target = hitTest(scene, point);
    const selected =
      target && state.selection.some((s) => sameTarget(s, target));
    if (!selected || event.shiftKey) {
      dispatch({ type: "select", target, add: event.shiftKey });
    }
    if (target && !event.shiftKey) {
      press.current = { x: event.clientX, y: event.clientY, dragging: false };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const at = press.current;
    if (!at) return;
    const k = width > 0 ? scene.width / width : 1;
    const dx = (event.clientX - at.x) * k;
    const dy = (event.clientY - at.y) * k;
    if (!at.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    at.dragging = true;
    dispatch({ type: "drag", dx: Math.round(dx), dy: Math.round(dy) });
  };

  // Fin du geste, par pointerup, pointercancel ou perte de capture : le
  // déplacement déjà fait est validé.
  const onPointerUp = () => {
    if (press.current?.dragging) dispatch({ type: "drop" });
    press.current = null;
  };

  const leaveSurface = () => {
    dispatch({ type: "select", target: null, add: false });
    const buttons = toolbarRef.current?.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    );
    buttons?.[0]?.focus();
  };

  const onDoubleClick = (event: { clientX: number; clientY: number }) => {
    const point = toScene(event);
    const target = point ? hitTest(scene, point) : null;
    if (target) openRename(target);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    if (mod && key.toLowerCase() === "z") {
      dispatch({ type: event.shiftKey ? "redo" : "undo" });
    } else if (mod && key.toLowerCase() === "y") {
      dispatch({ type: "redo" });
    } else if (mod && key === "Enter") {
      finish();
    } else if (key === "Tab") {
      // Ordre visuel ; après le dernier élément, on sort vers la barre ;
      // avant le premier, Maj+Tab laisse le navigateur remonter.
      const current = state.selection[state.selection.length - 1] ?? null;
      const next = nextInOrder(scene, current, event.shiftKey);
      if (!next) {
        if (event.shiftKey) {
          dispatch({ type: "select", target: null, add: false });
          return;
        }
        leaveSurface();
      } else {
        dispatch({ type: "select", target: next, add: false });
      }
    } else if (key === "Delete" || key === "Backspace") {
      dispatch({ type: "remove" });
    } else if (key === "F2" || key === "Enter") {
      const target = state.selection[state.selection.length - 1];
      if (target) openRename(target);
    } else if (key === "Escape") {
      // Échap ne termine pas : il vide la sélection.
      dispatch({ type: "select", target: null, add: false });
    } else if (key.startsWith("Arrow")) {
      const step = event.shiftKey ? 10 : 1;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      dispatch({ type: "move", dx, dy });
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const renameBox = renaming ? targetBox(scene, renaming.target) : null;

  return (
    <div
      className="border-border bg-card my-2 flex w-full flex-col overflow-hidden rounded-lg border"
      data-diagram-editor
      // QA 0.10.0-9 (D2) : Échap reste ici, il ne ramène pas à l'accueil.
      data-escape-consumer
      draggable={false}
      onDragStart={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={t`Diagram editing`}
        className="border-border flex flex-wrap items-center gap-0.5 border-b p-1"
      >
        <button
          type="button"
          aria-label={t({ message: "Undo", context: "drawing toolbar" })}
          title={t({ message: "Undo", context: "drawing toolbar" })}
          disabled={!canUndo(state)}
          onClick={() => dispatch({ type: "undo" })}
          className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5 disabled:opacity-40"
        >
          <ArrowCounterClockwise className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t({ message: "Redo", context: "drawing toolbar" })}
          title={t({ message: "Redo", context: "drawing toolbar" })}
          disabled={!canRedo(state)}
          onClick={() => dispatch({ type: "redo" })}
          className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5 disabled:opacity-40"
        >
          <ArrowClockwise className="size-4" />
        </button>
        <span className="text-muted-foreground mx-2 min-w-0 flex-1 text-xs">
          {/* QA 0.10.0-12 (point 3) : l'aide du renommage est ici, jamais
              rognée par un schéma bas. */}
          {renaming
            ? t`Enter: new line · Ctrl+Enter or click outside: confirm`
            : t`Drag to move · double-click or F2 to rename · Delete to remove · Ctrl+Enter to finish`}
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="text-muted-foreground hover:bg-muted hover:text-foreground shrink-0 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap"
        >
          {t`Cancel`}
        </button>
        <button
          type="button"
          onClick={finish}
          className="bg-primary text-primary-foreground ml-1 shrink-0 rounded-md px-2.5 py-1.5 text-sm font-medium whitespace-nowrap"
        >
          {t({ message: "Done", context: "diagram editing" })}
        </button>
      </div>
      <div
        ref={surfaceRef}
        role="application"
        aria-label={t`Diagram editor`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={onPointerUp}
        onDoubleClick={onDoubleClick}
        className="group relative w-full touch-none outline-none select-none"
        style={{ aspectRatio: `${scene.width} / ${scene.height}` }}
      >
        <canvas ref={canvasRef} className="block size-full" />
        {/* L'anneau de focus est un calque au-dessus du canvas : une ombre
            posée sur la surface serait peinte dessous (QA 0.10.0-11). */}
        <div
          data-focus-ring
          aria-hidden
          className="group-focus-visible:ring-ring pointer-events-none absolute inset-0 z-20 ring-inset group-focus-visible:ring-2"
        />
        {state.selection.map((target) => {
          const box = targetBox(scene, target);
          if (!box) return null;
          return (
            <div
              key={`${target.kind}:${target.kind === "link" ? `${target.from}>${target.to}` : target.id}`}
              aria-hidden
              className="border-primary pointer-events-none absolute rounded-md border-2 border-dashed"
              style={{
                left: (box.x - 3) * ratio,
                top: (box.y - 3) * ratio,
                width: (box.w + 6) * ratio,
                height: (box.h + 6) * ratio,
              }}
            />
          );
        })}
        {renaming && renameBox ? (
          <form
            className="bg-card border-border absolute z-10 flex flex-col gap-1 rounded-md border p-1 shadow-md"
            style={{
              left: Math.max(0, renameBox.x * ratio),
              // Borné dans la surface : un schéma bas ne rogne pas le champ.
              top: Math.max(
                0,
                Math.min(
                  renameBox.y * ratio,
                  scene.height * ratio -
                    (renaming.sub !== null ? RENAME_FORM_TALL : RENAME_FORM),
                ),
              ),
              width: Math.max(160, renameBox.w * ratio),
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            // QA 0.10.0-12 (KO-2) : un clic ailleurs valide, comme dans le
            // croquis ; passer du nom au détail ne valide pas.
            onBlur={(event) => {
              const next = event.relatedTarget;
              if (next instanceof Node && event.currentTarget.contains(next)) {
                return;
              }
              commitRename(next === surfaceRef.current);
            }}
            onSubmit={(event) => {
              event.preventDefault();
              commitRename();
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Escape") {
                event.preventDefault();
                cancelRename();
              } else if (
                event.key === "Enter" &&
                // Issue 991 : dans le nom, Entrée passe à la ligne ;
                // Ctrl+Entrée valide. Le détail tient sur une ligne.
                (event.ctrlKey ||
                  event.metaKey ||
                  !(event.target instanceof HTMLTextAreaElement))
              ) {
                event.preventDefault();
                commitRename();
              }
            }}
          >
            <textarea
              autoFocus
              aria-label={t`Label`}
              value={renaming.label}
              rows={Math.max(1, renaming.label.split("\n").length)}
              onChange={(event) =>
                setRenaming({ ...renaming, label: event.target.value })
              }
              className="bg-background resize-none rounded px-1.5 py-0.5 text-sm outline-none"
            />
            {renaming.sub !== null ? (
              <input
                aria-label={t`Detail`}
                placeholder={t`Detail`}
                value={renaming.sub}
                onChange={(event) =>
                  setRenaming({ ...renaming, sub: event.target.value })
                }
                className="bg-background text-muted-foreground rounded px-1.5 py-0.5 text-xs outline-none"
              />
            ) : null}
          </form>
        ) : null}
      </div>
    </div>
  );
}
