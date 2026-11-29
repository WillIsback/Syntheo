// Image jointe écrite en Markdown (issues 661, 697 et 800) : elle est désignée
// par l'identifiant de sa pièce jointe, `attachment://<id>`, jamais par une
// adresse de fichier. L'identifiant est le nom du fichier dans le dossier
// `attachments/` de la session, encodé en pourcentage : seuls A-Z, a-z, 0-9 et
// `-_.~` restent en clair, comme l'encodeur local de `crates/agent-access`
// (`attachment_image_src`). La table de cas commune aux deux encodeurs est
// `attachment-image-cases.json`.
export const ATTACHMENT_IMAGE_PREFIX = "attachment://";

/** Adresse `attachment://` d'une pièce jointe (identifiant encodé). */
export function attachmentImageSrc(attachmentId: string): string {
  return (
    ATTACHMENT_IMAGE_PREFIX +
    encodeURIComponent(attachmentId).replace(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    )
  );
}

/** Identifiant de pièce jointe d'une adresse `attachment://`, sinon null. */
export function attachmentIdFromImageSrc(src: unknown): string | null {
  if (typeof src !== "string" || !src.startsWith(ATTACHMENT_IMAGE_PREFIX)) {
    return null;
  }
  try {
    const id = decodeURIComponent(src.slice(ATTACHMENT_IMAGE_PREFIX.length));
    return id.length > 0 ? id : null;
  } catch {
    return null;
  }
}
