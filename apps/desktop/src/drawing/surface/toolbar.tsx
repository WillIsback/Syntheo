import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowUpRight,
  Circle,
  Cursor,
  Eraser,
  PencilSimple,
  Square,
  TextT,
} from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import { inkColor, type SketchMode } from "../sketch/ink";
import { SKETCH_INKS, type SketchInk } from "../sketch/scene";
import type { SketchTool } from "../sketch/tools";

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn([
        "text-muted-foreground hover:bg-muted hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md disabled:opacity-40",
        active && "bg-accent text-foreground",
      ])}
    >
      {children}
    </button>
  );
}

export function DrawingToolbar(props: {
  tool: SketchTool;
  ink: SketchInk;
  mode: SketchMode;
  canUndo: boolean;
  canRedo: boolean;
  onTool: (tool: SketchTool) => void;
  onInk: (ink: SketchInk) => void;
  onUndo: () => void;
  onRedo: () => void;
  onFinish: () => void;
  /** Bouton « Annuler » (quitter sans enregistrer), s'il est proposé. */
  onCancel?: () => void;
}) {
  const { t } = useLingui();
  const tools: { tool: SketchTool; label: string; icon: ReactNode }[] = [
    {
      tool: "select",
      label: t`Select (V)`,
      icon: <Cursor className="size-4" />,
    },
    { tool: "pen", label: t`Pen`, icon: <PencilSimple className="size-4" /> },
    { tool: "rect", label: t`Rectangle`, icon: <Square className="size-4" /> },
    { tool: "ellipse", label: t`Ellipse`, icon: <Circle className="size-4" /> },
    {
      tool: "arrow",
      label: t`Arrow`,
      icon: <ArrowUpRight className="size-4" />,
    },
    { tool: "text", label: t`Text`, icon: <TextT className="size-4" /> },
    { tool: "eraser", label: t`Eraser`, icon: <Eraser className="size-4" /> },
  ];
  const inkLabels: Record<SketchInk, string> = {
    green: t`Green ink`,
    black: t`Black ink`,
    red: t`Red ink`,
    ochre: t`Ochre ink`,
  };
  return (
    <div
      role="toolbar"
      aria-label={t`Drawing tools`}
      // QA 0.10.0-5 (D-b) : jamais plus large que le cadre ; à l'étroit, la
      // barre passe à la ligne au lieu de rogner ses boutons.
      className="border-border bg-card absolute top-2 left-1/2 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-0.5 rounded-lg border p-1 shadow-sm"
    >
      {tools.map((item) => (
        <ToolButton
          key={item.tool}
          label={item.label}
          active={props.tool === item.tool}
          onClick={() => props.onTool(item.tool)}
        >
          {item.icon}
        </ToolButton>
      ))}
      <span className="bg-border mx-1 h-5 w-px" />
      {SKETCH_INKS.map((ink) => (
        <ToolButton
          key={ink}
          label={inkLabels[ink]}
          active={props.ink === ink}
          onClick={() => props.onInk(ink)}
        >
          <span
            className="size-3.5 rounded-full"
            style={{ background: inkColor(ink, props.mode) }}
          />
        </ToolButton>
      ))}
      <span className="bg-border mx-1 h-5 w-px" />
      <ToolButton
        // QA 0.10.0-5 (D-c) : « Annuler » est déjà le bouton qui quitte.
        label={t({ message: "Undo", context: "drawing toolbar" })}
        disabled={!props.canUndo}
        onClick={props.onUndo}
      >
        <ArrowCounterClockwise className="size-4" />
      </ToolButton>
      <ToolButton
        label={t({ message: "Redo", context: "drawing toolbar" })}
        disabled={!props.canRedo}
        onClick={props.onRedo}
      >
        <ArrowClockwise className="size-4" />
      </ToolButton>
      {props.onCancel ? (
        <button
          type="button"
          onClick={props.onCancel}
          className="text-muted-foreground hover:bg-muted hover:text-foreground ml-1 shrink-0 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap"
        >
          {t`Cancel`}
        </button>
      ) : null}
      <button
        type="button"
        onClick={props.onFinish}
        className="bg-primary text-primary-foreground ml-1 shrink-0 rounded-md px-2.5 py-1.5 text-sm font-medium whitespace-nowrap"
      >
        {t`Finish drawing`}
      </button>
    </div>
  );
}
