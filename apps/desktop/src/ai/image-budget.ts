// Images envoyées au modèle : formats gérés, budget en octets et
// recompression. Code partagé par la synthèse (issue 804) et le chat
// (issue 806), déplacé tel quel depuis
// ~/store/zustand/ai-task/task-configs/enhance-images.ts et
// enhance-image-references.ts, qui le réexportent.

export type EnhanceImageContext = {
  base64: string;
  mimeType: string;
  filename?: string;
  /**
   * Identifiant de la pièce jointe (nom du fichier dans `attachments/`)
   * quand l'image en est une (issue 804) : il désigne l'image dans la
   * synthèse. Il reste côté application, seuls `base64` et `mimeType`
   * partent au fournisseur.
   */
  attachmentId?: string;
};

export const MAX_SOURCE_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_COUNT = 10;
export const MAX_IMAGE_BYTES = 128 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 768 * 1024;
const COMPRESSED_IMAGE_MIME_TYPE = "image/jpeg";
const MAX_COMPRESSED_IMAGE_EDGE = 1280;
const MIN_COMPRESSED_IMAGE_EDGE = 512;
const COMPRESSED_IMAGE_QUALITY_STEPS = [0.82, 0.72, 0.62, 0.52];

/** Formats envoyés au modèle, par extension. */
const EXTENSION_TO_MIME: Record<string, string> = {
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const SUPPORTED_IMAGE_MIME_TYPES = new Set(Object.values(EXTENSION_TO_MIME));

/**
 * Extensions d'images que le modèle ne reçoit pas : elles désignent bien une
 * image, mais aucun des formats gérés.
 */
const UNSUPPORTED_IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "heic",
  "heif",
  "ico",
  "svg",
  "tif",
  "tiff",
]);

export function getImageMimeType(extension: string | undefined): string | null {
  if (!extension) {
    return null;
  }

  return EXTENSION_TO_MIME[extension.toLowerCase()] ?? null;
}

function filenameExtension(filename: string | null | undefined): string {
  const name = (filename ?? "").split(/[\\/]/).pop() ?? "";
  const dotIndex = name.lastIndexOf(".");
  return dotIndex > 0 ? name.slice(dotIndex + 1).toLowerCase() : "";
}

function normalizeContentType(contentType: string | null | undefined): string {
  const base = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return base === "image/jpg" ? "image/jpeg" : base;
}

/**
 * Type d'un fichier si c'est un format d'image envoyé au modèle, sinon
 * `null` : l'extension d'abord, puis le type de contenu s'il est dans la
 * liste (fichier sans extension).
 */
export function imageMimeTypeForFile(
  contentType: string | null | undefined,
  filename: string | null | undefined,
): string | null {
  const extension = filenameExtension(filename);
  if (extension) {
    const byExtension = getImageMimeType(extension);
    if (byExtension) return byExtension;
    if (UNSUPPORTED_IMAGE_EXTENSIONS.has(extension)) return null;
  }
  const normalized = normalizeContentType(contentType);
  return SUPPORTED_IMAGE_MIME_TYPES.has(normalized) ? normalized : null;
}

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Nom d'enregistrement d'un fichier joint (issue 804) : une image d'un
 * format géré dont le nom n'a pas d'extension d'image (capture collée depuis
 * le presse-papiers, nommée « image » ou sans nom) reçoit l'extension de son
 * type. Sans elle, la pièce jointe n'est pas reconnue comme image : ni
 * envoyée au modèle, ni reprise dans la synthèse. Tout autre nom est gardé.
 */
export function attachmentFilenameForUpload(
  filename: string,
  contentType: string | null | undefined,
): string {
  const extension = MIME_TO_EXTENSION[normalizeContentType(contentType)];
  if (!extension) return filename;
  const current = filenameExtension(filename);
  if (getImageMimeType(current) || UNSUPPORTED_IMAGE_EXTENSIONS.has(current)) {
    return filename;
  }
  return `${filename || "image"}.${extension}`;
}

/**
 * Signatures des formats envoyés au modèle (mêmes types que la table des
 * extensions) : octets attendus à partir d'une position, `null` pour un
 * octet quelconque.
 */
const IMAGE_SIGNATURES: { mimeType: string; bytes: (number | null)[] }[] = [
  {
    mimeType: "image/png",
    bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  { mimeType: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mimeType: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] },
  { mimeType: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] },
  {
    // « RIFF », taille sur quatre octets, puis « WEBP ».
    mimeType: "image/webp",
    bytes: [
      0x52,
      0x49,
      0x46,
      0x46,
      null,
      null,
      null,
      null,
      0x57,
      0x45,
      0x42,
      0x50,
    ],
  },
];

/**
 * Format géré d'après les premiers octets du fichier, ou `null` si le
 * contenu est vide ou n'est pas une image PNG, JPEG, GIF ou WebP (texte ou
 * HEIC renommé .png, par exemple). Issue 806.
 */
export function detectImageMimeType(bytes: ArrayLike<number>): string | null {
  const signature = IMAGE_SIGNATURES.find(
    ({ bytes: expected }) =>
      bytes.length >= expected.length &&
      expected.every((byte, index) => byte === null || bytes[index] === byte),
  );
  return signature?.mimeType ?? null;
}

/**
 * Le fichier est-il une image, que son format soit géré ou non (SVG, HEIC,
 * TIFF, BMP…) : type `image/*` ou extension d'image connue.
 */
export function looksLikeImage(
  contentType: string | null | undefined,
  filename: string | null | undefined,
): boolean {
  if (normalizeContentType(contentType).startsWith("image/")) return true;
  const extension = filenameExtension(filename);
  return (
    !!getImageMimeType(extension) || UNSUPPORTED_IMAGE_EXTENSIONS.has(extension)
  );
}

export function getBase64ByteLength(base64: string): number {
  const normalized = base64.replace(/\s/g, "");
  const padding = normalized.endsWith("==")
    ? 2
    : normalized.endsWith("=")
      ? 1
      : 0;
  return Math.floor((normalized.length * 3) / 4) - padding;
}

export async function prepareImageForBudget(
  image: EnhanceImageContext,
  currentTotalBytes: number,
): Promise<EnhanceImageContext | null> {
  const targetBytes = Math.min(
    MAX_IMAGE_BYTES,
    MAX_TOTAL_IMAGE_BYTES - currentTotalBytes,
  );
  if (targetBytes <= 0) {
    return null;
  }

  const imageBytes = getBase64ByteLength(image.base64);
  if (imageBytes <= targetBytes) {
    return image;
  }

  return compressImageContext(image, targetBytes);
}

export async function compressImageContext(
  image: EnhanceImageContext,
  targetBytes: number,
): Promise<EnhanceImageContext | null> {
  if (
    typeof createImageBitmap !== "function" ||
    typeof fetch !== "function" ||
    typeof document === "undefined"
  ) {
    return null;
  }

  let bitmap: ImageBitmap;
  try {
    const response = await fetch(toDataUrl(image));
    bitmap = await createImageBitmap(await response.blob());
  } catch {
    return null;
  }

  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return null;
    }

    let maxEdge = MAX_COMPRESSED_IMAGE_EDGE;
    while (maxEdge >= MIN_COMPRESSED_IMAGE_EDGE) {
      const scale = Math.min(
        1,
        maxEdge / Math.max(bitmap.width, bitmap.height),
      );
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (const quality of COMPRESSED_IMAGE_QUALITY_STEPS) {
        const compressed = parseGeneratedImageDataUrl(
          canvas.toDataURL(COMPRESSED_IMAGE_MIME_TYPE, quality),
          image.filename,
        );
        if (
          compressed &&
          getBase64ByteLength(compressed.base64) <= targetBytes
        ) {
          // L'image recompressée reste la même pièce jointe (issue 804).
          return image.attachmentId
            ? { ...compressed, attachmentId: image.attachmentId }
            : compressed;
        }
      }

      maxEdge = Math.floor(maxEdge * 0.75);
    }
  } finally {
    bitmap.close?.();
  }

  return null;
}

export function toDataUrl(image: EnhanceImageContext): string {
  return `data:${image.mimeType};base64,${image.base64}`;
}

export function parseGeneratedImageDataUrl(
  src: string,
  filename: string | undefined,
): EnhanceImageContext | null {
  const match = src.match(
    /^data:(image\/(?:gif|jpe?g|png|webp));base64,(.+)$/i,
  );
  if (!match) {
    return null;
  }

  return {
    base64: match[2],
    mimeType: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1],
    filename,
  };
}

export function bytesToBase64(bytes: number[]): string {
  let binary = "";
  const chunkSize = 0x8000;

  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize));
  }

  return btoa(binary);
}
