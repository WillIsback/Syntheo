// Pied d'un schéma de la synthèse (issue 992, maquette A) : une ligne, avec
// à gauche la mention et la légende, à droite « Schéma / Croquis »,
// « Modifier » et le menu « … » (Régénérer, Style, Type, croquis).
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";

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
import { cn } from "@syntheo/utils";

import { DIAGRAM_TYPES, type DiagramType } from "../describe/diagram-schema";
import { type DiagramStyle, provenanceOf } from "../diagram/scene";
import { MENU_FITS_WINDOW } from "../menu-fit";
import type { DiagramFile } from "./diagram-file";
import { InstructionPopover } from "./instruction-popover";
import { diagramTypeName } from "./labels";
import { moreFocusKey, takeMoreFocus, wantMoreFocus } from "./more-focus";

import { useAttachmentResolver } from "~/session/hooks/useAttachmentResolver";

/**
 * Anneau de focus tracé dans le bouton (QA 0.10.0-15) : le clip-path
 * squircle de Button rogne l'anneau standard, décalé de 2 px vers
 * l'extérieur. Rogné aux coins par la même découpe, il en suit la forme.
 */
const INSET_FOCUS = "focus-visible:-outline-offset-2";

export function DiagramFooter({
  sessionId,
  file,
  busy,
  failed,
  incomplete = false,
  canRegenerate,
  canEditSketch,
  onEditSketch,
  sketchAttachmentId,
  onKeepSketch,
  onRegenerate,
  onStyle,
  onType,
  showAlternate,
  canRevert,
  onRevert,
  onEditDiagram,
}: {
  sessionId: string;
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
  onRegenerate: (instruction?: string) => void;
  onStyle: (style: DiagramStyle) => void;
  onType: (type: DiagramType) => void;
  /** Autre image sur place, à la place du schéma (issue 973). */
  showAlternate?: (view: { src: string; alt: string } | null) => void;
  canRevert?: boolean;
  onRevert?: () => void;
  /** Édition directe du schéma (issue 983). */
  onEditDiagram?: () => void;
}) {
  const { t } = useLingui();
  const resolve = useAttachmentResolver(sessionId);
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
                disabled={option === "sketch" && (!sketchSrc || !showAlternate)}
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
            className={cn("h-7 px-2.5", INSET_FOCUS)}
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
            wantMoreFocus(moreFocusKey(sessionId, sketchAttachmentId));
            onRegenerate(instruction);
          }}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={cn("h-7 w-7 p-0", INSET_FOCUS)}
                aria-label={t`More actions`}
                title={t`More actions`}
                ref={(button) =>
                  takeMoreFocus(
                    moreFocusKey(sessionId, sketchAttachmentId),
                    button,
                    !busy && !instructing,
                  )
                }
              >
                <DotsThree className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              collisionPadding={8}
              className={cn("min-w-56", MENU_FITS_WINDOW)}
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
                <DropdownMenuRadioItem value="diagramme" disabled={!canRestyle}>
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
