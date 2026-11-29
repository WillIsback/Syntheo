import {
  type AttachmentInfo,
  commands as fsSyncCommands,
} from "@syntheo/plugin-fs-sync";

import {
  type ImageReference,
  type IndexedImageReference,
  collectImageReferences,
  getPathFilename,
} from "./enhance-image-references";

import {
  type EnhanceImageContext,
  MAX_IMAGE_COUNT,
  MAX_SOURCE_IMAGE_BYTES,
  bytesToBase64,
  getBase64ByteLength,
  getImageMimeType,
  prepareImageForBudget,
} from "~/ai/image-budget";

export {
  type EnhanceImageContext,
  collectImageReferences,
  getBase64ByteLength,
} from "./enhance-image-references";

export async function collectEnhanceImageContext(
  sessionId: string,
  rawContent: string | string[],
): Promise<EnhanceImageContext[]> {
  const references = Array.isArray(rawContent)
    ? rawContent.flatMap(collectImageReferences)
    : collectImageReferences(rawContent);
  const images = await collectEnhanceImages(sessionId, references);
  return images.map(({ image }) => image);
}

type CollectedImage = {
  index: number;
  /** Indices de toutes les références qui désignent cette image. */
  indexes: number[];
  image: EnhanceImageContext;
};

/**
 * Images jointes à la requête, dans l'ordre des références, chacune avec
 * l'indice de sa référence : l'appelant numérote ainsi, dans le texte, les
 * images réellement jointes (issue 750). Une pièce jointe citée deux fois
 * (mémo du transcript et note, issue 804) n'est jointe qu'une fois ; `indexes`
 * porte les deux références, pour que chacune reçoive son rang.
 */
export async function collectEnhanceImages(
  sessionId: string,
  references: ImageReference[],
): Promise<CollectedImage[]> {
  const candidateRefs = getCandidateImageReferences(references);
  const images: CollectedImage[] = [];
  let totalImageBytes = 0;
  const seen = new Set<string>();
  const attachedById = new Map<string, CollectedImage>();
  let attachmentLookup:
    | {
        byId: Map<string, AttachmentInfo>;
        byFilename: Map<string, AttachmentInfo>;
      }
    | null
    | undefined;

  async function getAttachmentLookup() {
    if (attachmentLookup !== undefined) {
      return attachmentLookup;
    }

    const listResult = await fsSyncCommands.attachmentList(sessionId);
    if (listResult.status === "error") {
      console.warn(
        "[enhance] failed to list image attachments",
        listResult.error,
      );
      attachmentLookup = null;
      return attachmentLookup;
    }

    attachmentLookup = {
      byId: new Map(
        listResult.data.map((attachment) => [
          attachment.attachmentId,
          attachment,
        ]),
      ),
      byFilename: new Map(
        listResult.data.map((attachment) => [
          getPathFilename(attachment.path) || attachment.attachmentId,
          attachment,
        ]),
      ),
    };
    return attachmentLookup;
  }

  for (const ref of prioritizeImageReferences(candidateRefs)) {
    let sourceImage: EnhanceImageContext | null = null;
    let attachmentKey: string | undefined;
    // Plafond atteint : plus rien n'est joint, mais les références suivantes
    // peuvent encore désigner une image déjà jointe (issue 804).
    const full = images.length >= MAX_IMAGE_COUNT;

    if (ref.dataUrl) {
      if (full) {
        continue;
      }
      // Image gardée en data URL mais rattachée à une pièce jointe : la
      // synthèse la désigne par cet identifiant (issue 804), seulement si la
      // session liste cette pièce jointe. Sinon l'image part sans identifiant
      // et son repère sera retiré de la synthèse.
      const lookup = ref.attachmentId ? await getAttachmentLookup() : null;
      sourceImage =
        ref.attachmentId && lookup?.byId.has(ref.attachmentId)
          ? { ...ref.dataUrl, attachmentId: ref.attachmentId }
          : ref.dataUrl;
    } else {
      const lookup = await getAttachmentLookup();
      const attachment =
        (ref.attachmentId ? lookup?.byId.get(ref.attachmentId) : undefined) ??
        (ref.filename ? lookup?.byId.get(ref.filename) : undefined) ??
        (ref.filename ? lookup?.byFilename.get(ref.filename) : undefined);

      if (!attachment) {
        continue;
      }
      if (seen.has(attachment.attachmentId)) {
        attachedById.get(attachment.attachmentId)?.indexes.push(ref.index);
        continue;
      }
      if (full) {
        continue;
      }

      seen.add(attachment.attachmentId);
      attachmentKey = attachment.attachmentId;
      sourceImage = await readImageAttachment(sessionId, attachment);
    }

    if (!sourceImage) {
      continue;
    }

    const budgetedImage = await prepareImageForBudget(
      sourceImage,
      totalImageBytes,
    );
    if (!budgetedImage) {
      continue;
    }

    const imageBytes = getBase64ByteLength(budgetedImage.base64);
    const collected = {
      index: ref.index,
      indexes: [ref.index],
      image: budgetedImage,
    };
    images.push(collected);
    if (attachmentKey) {
      attachedById.set(attachmentKey, collected);
    }
    totalImageBytes += imageBytes;
  }

  return sortImageContexts(images);
}

function getCandidateImageReferences(
  references: ImageReference[],
): IndexedImageReference[] {
  return references.flatMap((ref, index) =>
    ref.dataUrl || ref.attachmentId || ref.filename ? [{ ...ref, index }] : [],
  );
}

function prioritizeImageReferences(
  references: IndexedImageReference[],
): IndexedImageReference[] {
  if (references.length <= MAX_IMAGE_COUNT) {
    return references;
  }

  const selectedIndexes = new Set<number>();
  for (let i = 0; i < MAX_IMAGE_COUNT; i++) {
    selectedIndexes.add(
      Math.round((i * (references.length - 1)) / (MAX_IMAGE_COUNT - 1)),
    );
  }

  const sampled = [...selectedIndexes].map((index) => references[index]);
  const remaining = references.filter(
    (_, index) => !selectedIndexes.has(index),
  );
  return [...sampled, ...remaining];
}

/** Ordre de la première référence de chaque image, alias compris. */
function sortImageContexts(images: CollectedImage[]): CollectedImage[] {
  const first = (image: CollectedImage) => Math.min(...image.indexes);
  return images.sort((a, b) => first(a) - first(b));
}

async function readImageAttachment(
  sessionId: string,
  attachment: AttachmentInfo,
): Promise<EnhanceImageContext | null> {
  const mimeType = getImageMimeType(attachment.extension);
  if (!mimeType) {
    return null;
  }

  const readResult = await fsSyncCommands.attachmentRead(
    sessionId,
    attachment.attachmentId,
  );
  if (readResult.status === "error") {
    console.warn("[enhance] failed to read image attachment", readResult.error);
    return null;
  }

  if (readResult.data.length > MAX_SOURCE_IMAGE_BYTES) {
    return null;
  }

  return {
    base64: bytesToBase64(readResult.data),
    mimeType,
    filename: attachment.attachmentId,
    attachmentId: attachment.attachmentId,
  };
}
