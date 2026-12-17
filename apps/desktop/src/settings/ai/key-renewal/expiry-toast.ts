import { t } from "@lingui/core/macro";

import type { ToastType } from "~/sidebar/toast/types";

// Bandeau après des échecs répétés du renouvellement (issue 920) : la date
// d'échéance et un lien vers les réglages du serveur concerné. Sans nom de
// fournisseur.

export function createKeyExpiryToast(
  expiring: { type: "llm" | "stt"; expires: number } | null,
  locale: string,
  { onOpen }: { onOpen: (type: "llm" | "stt") => void },
): ToastType | null {
  if (!expiring) return null;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(expiring.expires * 1000));
  return {
    id: `server-key-expiring-${expiring.type}`,
    description: t`Your server key expires on ${date}.`,
    variant: "warning",
    primaryAction: {
      label: t`Open settings`,
      onClick: () => onOpen(expiring.type),
    },
    lifecycle: { type: "persistent", dismissal: "day" },
  };
}
