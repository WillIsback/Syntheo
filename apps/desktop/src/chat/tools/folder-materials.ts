import { tool } from "ai";
import { z } from "zod";

import { commands as fsSyncCommands } from "@syntheo/plugin-fs-sync";

import { CONTEXT_TEXT_FIELD } from "./context-text";
import {
  resolveFolderImageTarget,
  resolveFolderPaths,
  type ToolCallOptions,
} from "./current-session";
import { extractPdfText, isPdfMaterial } from "./pdf-text";
import type { ToolDependencies } from "./types";

import {
  bytesToBase64,
  detectImageMimeType,
  imageMimeTypeForFile,
  looksLikeImage,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  prepareImageForBudget,
} from "~/ai/image-budget";
import { currentModelReadsImages } from "~/ai/model-reads-images";
import {
  diskAttachmentId,
  loadFolderMaterial,
} from "~/session/folder-attachments";

type FolderMaterialRecord = NonNullable<
  Awaited<ReturnType<typeof loadFolderMaterial>>
>;

const DEFAULT_READ_MAX_CHARS = 16_000;
const MAX_READ_CHARS = 30_000;

const maxCharsSchema = z
  .number()
  .int()
  .min(1_000)
  .max(MAX_READ_CHARS)
  .optional()
  .describe("Maximum material characters to return to the model");

function clampMaxChars(value: number | undefined): number {
  return Math.min(
    Math.max(value ?? DEFAULT_READ_MAX_CHARS, 1_000),
    MAX_READ_CHARS,
  );
}

function isReadableText(contentType: string, filename: string): boolean {
  if (contentType.startsWith("text/")) {
    return true;
  }
  if (
    contentType === "application/json" ||
    contentType === "application/xml" ||
    contentType === "application/javascript"
  ) {
    return true;
  }

  return /\.(txt|md|markdown|csv|json|xml|html|css|js|ts|tsx)$/i.test(filename);
}

function decodeUtf8(bytes: number[]): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(
    Uint8Array.from(bytes),
  );
}

function limitText(text: string, maxChars: number) {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }

  return {
    text: `${text.slice(0, maxChars).trimEnd()}\n\n[Content truncated]`,
    truncated: true,
  };
}

// Réponses à une image du dossier (issue 806). Elles vont au modèle, qui
// reformule pour l'utilisateur : en anglais, comme le reste de l'outil.
const IMAGE_MESSAGES = {
  attached:
    "The image is attached to the user's message of the current turn only; it is not available in later turns. Call read_folder_material again to look at it again. Refer to it by its filename; never write a link or a path to it.",
  unsupportedFormat:
    "This image format cannot be sent to the model: only PNG, JPEG, GIF or WebP images can be read. Tell the user; use the filename and folder notes, and do not guess the image's content.",
  modelDoesNotRead:
    'This file is an image and the selected model does not read images. Tell the user the image cannot be read with this model; the setting "The model reads images" ("Le modèle lit les images") in the AI model settings controls this. Do not guess the image\'s content.',
  settingsUnavailable:
    "This file is an image, but the settings could not be read to check whether the selected model reads images. Tell the user to try again; do not guess the image's content.",
  noAttachment:
    "This file is an image, but images cannot be attached in this conversation. Use the filename and folder notes; do not guess the image's content.",
  turnCountLimit:
    "The image limit for this turn is reached (10 images). Tell the user to ask about this image in a new message; do not guess its content.",
  turnBytesLimit:
    "The image size budget for this turn is used up (768 KB in total). Tell the user to ask about this image in a new message; do not guess its content.",
  tooLarge:
    "This image is too large to send to the model (over 8 MB). Tell the user; do not guess its content.",
  notReduced:
    "This image could not be reduced to the size limit for this turn. Tell the user; do not guess its content.",
  emptyFile:
    "This image file is empty. Tell the user; do not guess its content.",
  invalidContent:
    "This file is not a valid PNG, JPEG, GIF or WebP image: its content does not match its image format (it may be damaged, or another kind of file renamed). Tell the user; do not guess its content.",
} as const;

function imageResult(
  material: FolderMaterialRecord,
  readable: boolean,
  message: string,
) {
  return {
    status: "ok" as const,
    materialId: material.id,
    filename: material.filename,
    contentType: material.contentType,
    sizeBytes: material.sizeBytes,
    readable,
    kind: "image" as const,
    message,
  };
}

/**
 * Lit une image du dossier et la dépose dans le magasin du tour, sous
 * l'identifiant de l'appel d'outil. Ne lève pas pour une image illisible :
 * format non géré, modèle qui ne lit pas les images, réglages illisibles,
 * pas de magasin ou d'identifiant d'appel, fichier vide ou qui n'est pas
 * une image, tour plein. La sortie ne porte jamais l'image elle-même (ni
 * base64 ni contextText) : elle est affichée et enregistrée.
 */
async function readFolderImage(
  folderPath: string,
  material: FolderMaterialRecord,
  options: ToolCallOptions | undefined,
) {
  if (!imageMimeTypeForFile(material.contentType, material.filename)) {
    return imageResult(material, false, IMAGE_MESSAGES.unsupportedFormat);
  }

  // Contrôles synchrones d'abord (issue 806) : sans magasin ni identifiant
  // d'appel, ou pour une image annoncée trop lourde, aucun réglage ne
  // débloquerait la lecture ; ni les réglages ni le secret du fournisseur ne
  // sont lus.
  const target = resolveFolderImageTarget(options);
  if (!target) {
    return imageResult(material, false, IMAGE_MESSAGES.noAttachment);
  }
  if (material.sizeBytes > MAX_SOURCE_IMAGE_BYTES) {
    return imageResult(material, false, IMAGE_MESSAGES.tooLarge);
  }

  const reads = await currentModelReadsImages();
  if (reads.status === "error") {
    return imageResult(material, false, IMAGE_MESSAGES.settingsUnavailable);
  }
  if (!reads.reads) {
    return imageResult(material, false, IMAGE_MESSAGES.modelDoesNotRead);
  }

  // Réservation synchrone, avant la lecture disque et la recompression :
  // deux appels parallèles ne peuvent pas compter la même place.
  // La taille annoncée du fichier sert d'estimation : dix petites images
  // tiennent ensemble au lieu de six réservations de 128 Ko (issue 806).
  const reserved = target.store.reserve(material.sizeBytes);
  if (!reserved.ok) {
    return imageResult(
      material,
      false,
      reserved.reason === "count"
        ? IMAGE_MESSAGES.turnCountLimit
        : IMAGE_MESSAGES.turnBytesLimit,
    );
  }
  const { reservation } = reserved;

  try {
    const result = await fsSyncCommands.folderAttachmentRead(
      folderPath,
      diskAttachmentId(material.relativePath),
    );
    if (result.status === "error") {
      return {
        status: "error" as const,
        message: result.error,
        materialId: material.id,
        filename: material.filename,
      };
    }
    // La taille annoncée peut être fausse : le contrôle sur la taille lue
    // reste.
    if (result.data.length > MAX_SOURCE_IMAGE_BYTES) {
      return imageResult(material, false, IMAGE_MESSAGES.tooLarge);
    }
    if (result.data.length === 0) {
      return imageResult(material, false, IMAGE_MESSAGES.emptyFile);
    }
    // Le contenu doit être l'un des formats gérés, quelle que soit
    // l'extension : un fichier qui n'est pas une image n'est ni déposé ni
    // annoncé « attached ». Un format géré sous une autre extension (JPEG
    // nommé .png) part sous le type lu dans ses premiers octets.
    const contentMimeType = detectImageMimeType(result.data);
    if (!contentMimeType) {
      return imageResult(material, false, IMAGE_MESSAGES.invalidContent);
    }

    // Fichier plus lourd qu'annoncé : la réservation grandit tout de suite,
    // sans attente intermédiaire, tant que le budget le permet ; au-delà,
    // l'image est recompressée à la place retenue.
    target.store.grow(reservation, result.data.length);

    // Le total passé fait viser exactement la place réservée.
    const prepared = await prepareImageForBudget(
      {
        base64: bytesToBase64(result.data),
        mimeType: contentMimeType,
        filename: material.filename,
      },
      MAX_TOTAL_IMAGE_BYTES - reservation.targetBytes,
    );
    if (
      !prepared ||
      !target.store.commit(reservation, target.toolCallId, {
        base64: prepared.base64,
        mimeType: prepared.mimeType,
        filename: material.filename,
        materialId: material.id,
      })
    ) {
      return imageResult(material, false, IMAGE_MESSAGES.notReduced);
    }
    return imageResult(material, true, IMAGE_MESSAGES.attached);
  } finally {
    // Sans effet après un dépôt ; rend la place sur tout autre chemin, y
    // compris une exception de la lecture disque.
    target.store.release(reservation);
  }
}

export const buildReadFolderMaterialTool = (deps: ToolDependencies) =>
  tool({
    description:
      "Read a folder material such as a syllabus, PDF, text file or image attached to the current folder. Use the material IDs listed in folder context. An image is attached to the conversation for the current turn when the selected model reads images.",
    inputSchema: z.object({
      materialId: z
        .string()
        .describe("Folder material id from the folder context list"),
      maxChars: maxCharsSchema,
    }),
    execute: async (
      params: { materialId: string; maxChars?: number },
      options?: ToolCallOptions,
    ) => {
      const folderPaths = resolveFolderPaths(deps, options);
      if (folderPaths.length === 0) {
        return {
          status: "error" as const,
          message: "No folder is selected",
        };
      }

      let folderPath = folderPaths[0];
      let material = await loadFolderMaterial(folderPath, params.materialId);
      for (const candidate of folderPaths.slice(1)) {
        if (material) break;
        folderPath = candidate;
        material = await loadFolderMaterial(folderPath, params.materialId);
      }
      if (!material) {
        return {
          status: "error" as const,
          message: `Could not find folder material ${params.materialId}`,
          materialId: params.materialId,
        };
      }

      if (looksLikeImage(material.contentType, material.filename)) {
        return readFolderImage(folderPath, material, options);
      }

      const attachmentId = diskAttachmentId(material.relativePath);
      const result = await fsSyncCommands.folderAttachmentRead(
        folderPath,
        attachmentId,
      );
      if (result.status === "error") {
        return {
          status: "error" as const,
          message: result.error,
          materialId: material.id,
          filename: material.filename,
        };
      }

      if (isPdfMaterial(material.contentType, material.filename)) {
        const extracted = await extractPdfText(result.data);
        if (extracted) {
          const limited = limitText(extracted, clampMaxChars(params.maxChars));
          return {
            status: "ok" as const,
            materialId: material.id,
            filename: material.filename,
            contentType: material.contentType,
            sizeBytes: material.sizeBytes,
            readable: true,
            truncated: limited.truncated,
            [CONTEXT_TEXT_FIELD]: limited.text,
          };
        }

        return {
          status: "ok" as const,
          materialId: material.id,
          filename: material.filename,
          contentType: material.contentType,
          sizeBytes: material.sizeBytes,
          readable: false,
          message:
            "Could not extract text from this PDF. Use the filename and folder notes.",
        };
      }

      if (!isReadableText(material.contentType, material.filename)) {
        return {
          status: "ok" as const,
          materialId: material.id,
          filename: material.filename,
          contentType: material.contentType,
          sizeBytes: material.sizeBytes,
          readable: false,
          message:
            "This file is binary. Text extraction is not available yet; use the filename and folder notes.",
        };
      }

      const limited = limitText(
        decodeUtf8(result.data),
        clampMaxChars(params.maxChars),
      );
      return {
        status: "ok" as const,
        materialId: material.id,
        filename: material.filename,
        contentType: material.contentType,
        sizeBytes: material.sizeBytes,
        readable: true,
        truncated: limited.truncated,
        [CONTEXT_TEXT_FIELD]: limited.text,
      };
    },
  });

export const folderMaterialTestInternals = {
  isReadableText,
  decodeUtf8,
  limitText,
};
