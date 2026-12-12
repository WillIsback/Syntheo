import { Trans, useLingui } from "@lingui/react/macro";
import type { KeyboardEvent, ReactNode } from "react";

import { cn } from "@syntheo/utils";

import {
  normalizeDiagramStyle,
  normalizeTableauFont,
} from "~/drawing/diagram/preferences";
import { useSetSettingValue } from "~/settings/queries";
import type { SettingId } from "~/settings/search-index";
import { useConfigValue } from "~/shared/config";

// Mode Dessin (spec § 9.2 et § 9.8) : style des schémas mis au propre dans
// la synthèse, et police des libellés du style Tableau.

type Option<T extends string> = {
  value: T;
  label: string;
  description: string;
  sample: ReactNode;
};

const NEXT = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS = new Set(["ArrowLeft", "ArrowUp"]);

function RadioCards<T extends string>({
  settingId,
  title,
  description,
  ariaLabel,
  value,
  options,
  onChange,
}: {
  settingId: SettingId;
  title: ReactNode;
  description: ReactNode;
  ariaLabel: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = options.findIndex((o) => o.value === value);
    let next: number | null = null;
    if (NEXT.has(event.key)) next = (index + 1) % options.length;
    if (PREVIOUS.has(event.key))
      next = (index - 1 + options.length) % options.length;
    if (next === null) return;
    event.preventDefault();
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    const group = event.currentTarget.parentElement;
    group?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
  };

  return (
    <section data-setting-id={settingId} className="flex flex-col gap-3">
      <div>
        <h3 className="text-[15px] font-medium">{title}</h3>
        <p className="text-muted-foreground text-[13px]">{description}</p>
      </div>
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        className="grid gap-3 sm:grid-cols-2"
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className={cn([
                "bg-background text-foreground focus-visible:ring-ring focus-visible:ring-offset-background flex cursor-pointer flex-col gap-1 rounded-2xl border p-3 text-left transition-[background-color,border-color,scale] duration-150 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.98]",
                selected
                  ? "border-foreground/50 bg-accent/40 shadow-xs"
                  : "border-border hover:border-foreground/30 hover:bg-accent/20",
              ])}
              onClick={() => onChange(option.value)}
              onKeyDown={onKeyDown}
            >
              <span className="text-sm font-medium">{option.label}</span>
              <span aria-hidden="true">{option.sample}</span>
              <span className="text-muted-foreground text-xs leading-snug">
                {option.description}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function DiagramStyleSettings() {
  const { t } = useLingui();
  const sample = t`Internal server`;
  const style = normalizeDiagramStyle(useConfigValue("diagram_style"));
  const font = normalizeTableauFont(useConfigValue("diagram_tableau_font"));
  const setStyle = useSetSettingValue("diagram_style");
  const setFont = useSetSettingValue("diagram_tableau_font");

  return (
    <div className="flex flex-col gap-6">
      <RadioCards
        settingId="diagram-style"
        title={<Trans>Diagram style</Trans>}
        description={
          <Trans>
            How Syntheo draws the diagram it tidies up from your sketch, in the
            summary. Each diagram can still switch on its own.
          </Trans>
        }
        ariaLabel={t`Diagram style`}
        value={style}
        onChange={setStyle}
        options={[
          {
            value: "diagramme",
            label: t`Diagram`,
            description: t`Clean and calm, in the colors of your palette.`,
            sample: (
              <span className="border-input bg-card mt-1 block h-6 w-20 rounded-md border" />
            ),
          },
          {
            value: "tableau",
            label: t`Whiteboard`,
            description: t`Hand-drawn lines, as on a meeting room board.`,
            sample: (
              <span className="border-foreground/70 bg-card mt-1 block h-6 w-20 rotate-[-1deg] rounded-[6px_9px_5px_8px] border-[1.5px]" />
            ),
          },
        ]}
      />
      <RadioCards
        settingId="diagram-tableau-font"
        title={<Trans>Whiteboard lettering</Trans>}
        description={
          <Trans>
            Font of the labels in the Whiteboard style. Titles and legend stay
            in the app font.
          </Trans>
        }
        ariaLabel={t`Whiteboard lettering`}
        value={font}
        onChange={setFont}
        options={[
          {
            value: "kalam",
            label: t`Kalam, handwritten`,
            description: t`Looks like a marker on a board.`,
            sample: <span className="font-kalam text-base">{sample}</span>,
          },
          {
            value: "geist",
            label: t`Geist, print`,
            description: t`The app font, easier to read at small sizes.`,
            sample: <span className="text-sm font-medium">{sample}</span>,
          },
        ]}
      />
    </div>
  );
}
