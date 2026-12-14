// « Régénérer avec une consigne… » (décision de William, spec § 12.8),
// ancrée au bouton « … » du pied de figure (issue 992).
import { Trans, useLingui } from "@lingui/react/macro";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "@syntheo/ui/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@syntheo/ui/components/ui/popover";
import { Textarea } from "@syntheo/ui/components/ui/textarea";

/** Longueur d'une consigne : une ou deux phrases (spec § 12.8). */
const INSTRUCTION_MAX = 300;

/**
 * « Régénérer avec une consigne… » (décision de William, spec § 12.8) :
 * une ou deux phrases qui orientent la nouvelle passe.
 */
export function InstructionPopover({
  open,
  onOpenChange,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (instruction: string) => void;
  /** Ancre : le bouton « … » dont le menu ouvre la consigne (issue 992). */
  children: ReactNode;
}) {
  const { t } = useLingui();
  const [text, setText] = useState("");
  const anchorRef = useRef<HTMLSpanElement>(null);
  const submit = () => {
    const instruction = text.trim();
    if (!instruction) return;
    onOpenChange(false);
    setText("");
    onSubmit(instruction);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <span ref={anchorRef} className="inline-flex">
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="flex w-80 flex-col gap-2"
        data-escape-consumer=""
        // QA 0.10.0-13 : sans déclencheur, Radix rendait le focus à BODY ;
        // il revient au bouton « … », comme après le menu.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          anchorRef.current?.querySelector("button")?.focus();
        }}
      >
        <Textarea
          aria-label={t`What should change?`}
          placeholder={t`For example: add the delivery step after the bakehouse.`}
          maxLength={INSTRUCTION_MAX}
          rows={3}
          value={text}
          autoFocus
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">
            {text.length}/{INSTRUCTION_MAX}
          </span>
          <Button size="sm" disabled={!text.trim()} onClick={submit}>
            <Trans>Regenerate this diagram</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
