import { useLingui } from "@lingui/react/macro";
import { Fragment, type ReactNode } from "react";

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
import { type ArrowHeads, SKETCH_INKS, type SketchInk } from "../sketch/scene";
import type { SketchTool } from "../sketch/tools";

/** Icône d'un trait avec 0, 1 ou 2 pointes (issue 990). */
function HeadsIcon({ heads }: { heads: ArrowHeads }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 10"
      className="h-2.5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1={2} y1={5} x2={18} y2={5} />
      {heads !== "none" ? <polyline points="13,1.5 18,5 13,8.5" /> : null}
      {heads === "both" ? <polyline points="7,1.5 2,5 7,8.5" /> : null}
    </svg>
  );
}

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
  /** Encre montrée active ; null : aucune (sélection d'encres mêlées). */
  ink: SketchInk | null;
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
  /** Pointes de la flèche (issue 990) : prochain tracé ou flèche choisie. */
  arrowHeads?: ArrowHeads;
  onArrowHeads?: (heads: ArrowHeads) => void;
  /** Une flèche est sélectionnée : le choix des pointes reste visible. */
  showArrowHeads?: boolean;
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
  const headLabels: Record<ArrowHeads, string> = {
    none: t`No arrowhead (line)`,
    end: t`One arrowhead`,
    both: t`Two arrowheads`,
  };
  const { onArrowHeads } = props;
  const headsGroup =
    onArrowHeads && (props.tool === "arrow" || props.showArrowHeads) ? (
      <div
        role="group"
        aria-label={t`Arrowheads`}
        className="bg-muted mx-0.5 flex shrink-0 items-center gap-0.5 rounded-md p-0.5"
      >
        {(["none", "end", "both"] as const).map((heads) => (
          <ToolButton
            key={heads}
            label={headLabels[heads]}
            active={(props.arrowHeads ?? "end") === heads}
            onClick={() => onArrowHeads(heads)}
          >
            <HeadsIcon heads={heads} />
          </ToolButton>
        ))}
      </div>
    ) : null;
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
      className="border-border bg-card mx-auto mt-2 mb-1 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-0.5 rounded-lg border p-1 shadow-sm"
    >
      {tools.map((item) => (
        <Fragment key={item.tool}>
          <ToolButton
            label={item.label}
            active={props.tool === item.tool}
            onClick={() => props.onTool(item.tool)}
          >
            {item.icon}
          </ToolButton>
          {item.tool === "arrow" ? headsGroup : null}
        </Fragment>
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
