import { Trans } from "@lingui/react/macro";
import { type ReactNode, useEffect, useRef } from "react";

import type { SettingId } from "~/settings/search-index";
import { useSettingFocus } from "~/settings/setting-focus";

// « Avancé » (0.9.0) : une seule section repliée en bas de page, avec les
// mêmes réglages que l'assistant sous leur forme technique. Elle s'ouvre
// d'elle-même quand une demande de focus vise un de ses réglages (recherche,
// toast, « Enregistrer et choisir le protocole »).
export function AdvancedSection({
  settingIds,
  children,
}: {
  settingIds: readonly SettingId[];
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pending = useSettingFocus((state) => state.pending);
  const targeted = !!pending && settingIds.includes(pending);

  useEffect(() => {
    if (targeted && ref.current) ref.current.open = true;
  }, [targeted]);

  return (
    <details ref={ref} className="group flex flex-col gap-3">
      <summary className="cursor-pointer text-[15px] font-semibold">
        <Trans>Advanced</Trans>
      </summary>
      <div className="mt-3 flex flex-col gap-[26px]">
        <p className="text-muted-foreground text-[13px]">
          <Trans>
            The same settings as the assistant, in technical form. What you
            change here shows at once on the card above, and the other way
            round.
          </Trans>
        </p>
        {children}
      </div>
    </details>
  );
}
