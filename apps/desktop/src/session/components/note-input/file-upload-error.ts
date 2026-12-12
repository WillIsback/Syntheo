import { t } from "@lingui/core/macro";

import { FileUploadError } from "@syntheo/editor/plugins";

// Message de l'échec d'ajout d'une image ou d'une pièce jointe collée ou
// déposée, dans la langue de l'interface (issue 871). Une cause inconnue
// (erreur d'enregistrement, message technique en anglais) donne le message
// général ; le détail reste dans le journal.
export function fileUploadErrorMessage(error: unknown, file?: File): string {
  const image = file?.type.startsWith("image/") ?? true;
  const reason = error instanceof FileUploadError ? error.reason : null;
  if (image) {
    switch (reason) {
      case "too_large":
        return t`Image not added: it is larger than 4 MB.`;
      case "unreadable":
        return t`Image not added: it could not be read.`;
      case "unsupported_type":
        return t`Image not added: this image format is not supported.`;
      default:
        return t`Image not added.`;
    }
  }
  return reason === "too_large"
    ? t`Attachment not added: it is larger than 4 MB.`
    : t`Attachment not added.`;
}
