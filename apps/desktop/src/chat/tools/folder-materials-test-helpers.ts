// Aides partagées des tests de read_folder_material sur les images du
// dossier (issue 806) : folder-materials.test.ts et
// folder-materials-images.test.ts. Chaque fichier garde ses propres
// vi.mock et passe ses simulations aux aides qui en ont besoin.

import { expect, type Mock, vi } from "vitest";

import { FolderImageStore } from "./folder-image-store";
import { buildReadFolderMaterialTool } from "./folder-materials";

export const SERVER = "http://serveur.example:8080/v1";

export function storedSettings(choice: "yes" | "no") {
  return {
    values: {
      current_llm_provider: "local",
      current_llm_model: "modele-local",
      llm_image_input: JSON.stringify({
        [`${SERVER}|modele-local`]: { choice },
      }),
    },
  };
}

export function imageMaterial(
  filename = "schema.png",
  contentType = "image/png",
  sizeBytes = 2_000,
) {
  return {
    id: `mat-${filename}`,
    filename,
    contentType,
    sizeBytes,
    relativePath: `materials/${filename}`,
  };
}

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * `length` octets d'un fichier PNG : la signature, puis du remplissage.
 * Le contenu n'est pas décodable, mais il passe le contrôle des premiers
 * octets.
 */
export function bytesOf(length: number, header = PNG_SIGNATURE): number[] {
  return Array.from({ length }, (_, index) =>
    index < header.length ? header[index] : index % 251,
  );
}

export function chatOptions(
  folderImages: unknown,
  ...rest: [toolCallId?: string | undefined]
) {
  const toolCallId = rest.length > 0 ? rest[0] : "appel-1";
  return {
    toolCallId,
    context: {
      currentSessionId: undefined,
      mentionedFolderPaths: ["Projets/Atelier"],
      folderImages,
    },
  };
}

export function readTool() {
  return buildReadFolderMaterialTool({ getFolderFilter: () => null } as any);
}

export function expectNoImageData(result: unknown, store?: FolderImageStore) {
  const serialized = JSON.stringify(result);
  expect(result).not.toHaveProperty("contextText");
  expect(serialized).not.toContain("base64");
  expect(serialized.length).toBeLessThan(2_000);
  const stored = store?.get("appel-1");
  if (stored) {
    expect(serialized).not.toContain(stored.base64.slice(0, 64));
  }
}

type ParallelMocks = {
  loadFolderMaterial: Mock;
  folderAttachmentRead: Mock;
};

/**
 * Douze lectures lancées ensemble ; la lecture disque ne répond qu'après
 * que toutes ont commencé : le budget doit être retenu avant l'attente.
 */
export async function readInParallel(
  mocks: ParallelMocks,
  imageBytes: number,
  announcedBytes: number,
) {
  mocks.loadFolderMaterial.mockResolvedValue(
    imageMaterial("schema.png", "image/png", announcedBytes),
  );
  let releaseReads!: () => void;
  const readsReleased = new Promise<void>((resolve) => {
    releaseReads = resolve;
  });
  mocks.folderAttachmentRead.mockImplementation(async () => {
    await readsReleased;
    return { status: "ok", data: bytesOf(imageBytes) };
  });
  const store = new FolderImageStore();
  const tool = readTool() as any;
  let settled = 0;
  const pending = Array.from({ length: 12 }, (_, index) =>
    tool
      .execute(
        { materialId: "mat-schema.png" },
        chatOptions(store, `appel-${index}`),
      )
      .finally(() => {
        settled += 1;
      }),
  );
  // Chaque lecture a soit répondu, soit atteint la lecture disque.
  await vi.waitFor(() =>
    expect(settled + mocks.folderAttachmentRead.mock.calls.length).toBe(12),
  );
  releaseReads();
  const results: any[] = await Promise.all(pending);
  return { store, results };
}
