import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

// Capsule en Synthèse : « Illustrer » (spec § 11.3, lot 11, issue 966) ajoute à
// la fin de la synthèse un schéma, un tableau ou un croquis tiré d'elle.
import {
  AppFloatingPanel,
  appFloatingMenuPanelClassName,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@syntheo/ui/components/ui/dropdown-menu";
import { toast } from "@syntheo/ui/components/ui/toast";

import { capsuleButtonClassName } from "./index";

import { useLanguageModel } from "~/ai/hooks";
import { createDrawingStoreDeps } from "~/drawing/frame/use-drawing-store";
import {
  type IllustrationIo,
  type IllustrationKind,
  runIllustration,
  useIllustrationStore,
} from "~/drawing/illustrate/run";
import { diagramLabels } from "~/drawing/summary/labels";
import { loadMeetingContext } from "~/drawing/summary/meeting-context";
import { useIntelligenceDisabled } from "~/settings/managed";
import { getStoredSettingValues } from "~/settings/queries";

export function CapsuleIllustrateMenu({
  sessionId,
  enhancedNoteId,
  summary,
}: {
  sessionId: string;
  enhancedNoteId: string;
  /** Synthèse en Markdown. */
  summary: string;
}) {
  const { t } = useLingui();
  const model = useLanguageModel();
  const blocked = useIntelligenceDisabled().blocked;
  const pending = useIllustrationStore((store) => store.pending[sessionId]);
  const io = useMemo<IllustrationIo>(
    () => ({
      deps: createDrawingStoreDeps(),
      preferences: async () => {
        const { values } = await getStoredSettingValues();
        return {
          style: values.diagram_style,
          tableauFont: values.diagram_tableau_font,
        };
      },
      labels: diagramLabels,
      language: async () => (await loadMeetingContext(sessionId)).language,
    }),
    [sessionId],
  );
  const disabled =
    !model || blocked || Boolean(pending) || !enhancedNoteId || !summary.trim();

  const illustrate = async (kind: IllustrationKind) => {
    if (!model || disabled) return;
    const result = await runIllustration(
      { kind, model, sessionId, enhancedNoteId, summary },
      io,
    );
    if (result === "empty") {
      toast(t`The summary gave nothing to illustrate.`);
    } else if (result === "failed") {
      toast.error(t`The illustration failed. Try again.`);
    }
  };

  const items: { kind: IllustrationKind; label: string }[] = [
    { kind: "schema", label: t({ message: "Diagram", context: "illustrate" }) },
    { kind: "tableau", label: t({ message: "Table", context: "illustrate" }) },
    { kind: "croquis", label: t({ message: "Sketch", context: "illustrate" }) },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={capsuleButtonClassName("ghost")}
        >
          {pending ? t`Illustrating…` : t`Illustrate`}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent variant="app" align="center" side="top">
        <AppFloatingPanel className={appFloatingMenuPanelClassName}>
          {items.map((item) => (
            <DropdownMenuItem
              key={item.kind}
              disabled={disabled}
              onSelect={() => void illustrate(item.kind)}
            >
              {item.label}
            </DropdownMenuItem>
          ))}
        </AppFloatingPanel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
