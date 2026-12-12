import { useLingui } from "@lingui/react/macro";

import { PencilSimple } from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import {
  ariaShortcut,
  type ShortcutPlatform,
  shortcutTooltip,
} from "~/shared/shortcuts";

// Crayon de la capsule (issue 756) : ouvre un dessin au curseur de la note
// pendant l'écoute, comme Ctrl Maj D.
export function DrawButton({
  onClick,
  os,
}: {
  onClick: () => void;
  os: ShortcutPlatform;
}) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      data-capsule-draw=""
      aria-label={t`Draw`}
      aria-keyshortcuts={ariaShortcut("openDrawing", os)}
      title={shortcutTooltip(t`Open a drawing in the note`, "openDrawing", os)}
      onClick={onClick}
      className={cn([
        "rounded-pill grid size-8 shrink-0 place-items-center transition-colors",
        "focus-visible:ring-primary-foreground focus-visible:ring-offset-primary focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
        "hover:bg-primary-foreground/10",
      ])}
    >
      <PencilSimple aria-hidden="true" className="size-4" />
    </button>
  );
}
