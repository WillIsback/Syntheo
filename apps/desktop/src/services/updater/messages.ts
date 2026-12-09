import { t } from "@lingui/core/macro";

import type { UpdaterErrorCode } from "./store";

// Textes partagés par la section des Paramètres et le toast de la barre
// latérale (issue 906).

// Libellé par code d'erreur (issue 601) : le détail technique est dans le
// journal, pas à l'écran.
export function updateErrorMessage(code: UpdaterErrorCode | null): string {
  switch (code) {
    // Pas de renvoi vers le téléchargement manuel : il ferait installer à la
    // main le fichier que la vérification vient de refuser.
    case "signature":
      return t`The update's signature could not be verified: nothing was installed. Try again later; if it happens again, report it.`;
    case "offline":
      return t`Can't reach the update server. Check your connection, then try again.`;
    case "interrupted":
      return t`The download was interrupted. Try again.`;
    case "manifest":
      return t`The update information could not be read. Try again later, or use the release page.`;
    default:
      return t`The update failed. Try again, or use the release page.`;
  }
}

export function downloadPercent(
  progress: { downloaded: number; total: number | null } | null,
): number | null {
  return progress?.total && progress.total > 0
    ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
    : null;
}

export function formatMegabytes(bytes: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "megabyte",
    maximumFractionDigits: 0,
  }).format(bytes / 1_000_000);
}
