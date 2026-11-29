import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  folderAttachmentRead: vi.fn(),
  loadFolderMaterial: vi.fn(),
  getStoredSettingValues: vi.fn(),
  getStoredAiProvider: vi.fn(),
}));

// Décision « le modèle lit les images » réelle (model-reads-images.ts) : seuls
// les réglages enregistrés et l'adresse du serveur sont simulés.
vi.mock("~/settings/queries", () => ({
  getStoredSettingValues: mocks.getStoredSettingValues,
}));

vi.mock("~/settings/providers", () => ({
  getStoredAiProvider: mocks.getStoredAiProvider,
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    folderAttachmentRead: mocks.folderAttachmentRead,
  },
}));

vi.mock("~/session/folder-attachments", () => ({
  diskAttachmentId: (relativePath: string) => {
    const parts = relativePath.split("/");
    return parts[parts.length - 1] ?? relativePath;
  },
  loadFolderMaterial: mocks.loadFolderMaterial,
}));

import { FolderImageStore } from "./folder-image-store";
import {
  buildReadFolderMaterialTool,
  folderMaterialTestInternals,
} from "./folder-materials";

import {
  getBase64ByteLength,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
  MAX_TOTAL_IMAGE_BYTES,
} from "~/ai/image-budget";

describe("read_folder_material", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadFolderMaterial.mockResolvedValue({
      id: "mat-1",
      filename: "syllabus.txt",
      contentType: "text/plain",
      sizeBytes: 12,
      relativePath: "materials/syllabus.txt",
    });
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: Array.from(new TextEncoder().encode("Week 1: intro")),
    });
  });

  it("requires an active folder", async () => {
    const tool = buildReadFolderMaterialTool({} as any);
    await expect(
      (tool as any).execute({ materialId: "mat-1" }),
    ).resolves.toMatchObject({
      status: "error",
      message: "No folder is selected",
    });
    expect(mocks.loadFolderMaterial).not.toHaveBeenCalled();
  });

  it("returns readable text for folder-scoped materials", async () => {
    const tool = buildReadFolderMaterialTool({
      getFolderFilter: () => "CS 101",
    } as any);
    const result = await (tool as any).execute({ materialId: "mat-1" });

    expect(mocks.loadFolderMaterial).toHaveBeenCalledWith("CS 101", "mat-1");
    expect(mocks.folderAttachmentRead).toHaveBeenCalledWith(
      "CS 101",
      "syllabus.txt",
    );
    expect(result).toMatchObject({
      status: "ok",
      materialId: "mat-1",
      filename: "syllabus.txt",
      readable: true,
      contextText: "Week 1: intro",
    });
  });

  it("reads the material of the folder passed by the chat", async () => {
    const tool = buildReadFolderMaterialTool({
      getFolderFilter: () => null,
    } as any);
    const result = await (tool as any).execute(
      { materialId: "mat-1" },
      {
        context: {
          currentSessionId: undefined,
          mentionedFolderPaths: ["Projets/Atelier"],
        },
      },
    );

    expect(mocks.loadFolderMaterial).toHaveBeenCalledWith(
      "Projets/Atelier",
      "mat-1",
    );
    expect(result).toMatchObject({
      status: "ok",
      materialId: "mat-1",
      contextText: "Week 1: intro",
    });
  });

  it("extracts text from folder-scoped PDFs", async () => {
    const { deflateSync } = await import("node:zlib");
    const compressed = deflateSync(
      Buffer.from("BT (Office hours) Tj ET", "latin1"),
    );
    const pdf = Buffer.concat([
      Buffer.from(
        `%PDF-1.1\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
        "latin1",
      ),
      compressed,
      Buffer.from("\nendstream\nendobj\n", "latin1"),
    ]);

    mocks.loadFolderMaterial.mockResolvedValue({
      id: "mat-2",
      filename: "syllabus.pdf",
      contentType: "application/pdf",
      sizeBytes: pdf.length,
      relativePath: "materials/syllabus.pdf",
    });
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: Array.from(pdf),
    });

    const tool = buildReadFolderMaterialTool({
      getFolderFilter: () => "CS 101",
    } as any);
    await expect(
      (tool as any).execute({ materialId: "mat-2" }),
    ).resolves.toMatchObject({
      status: "ok",
      filename: "syllabus.pdf",
      readable: true,
      contextText: "Office hours",
    });
    expect(
      folderMaterialTestInternals.isReadableText(
        "application/pdf",
        "syllabus.pdf",
      ),
    ).toBe(false);
  });
});

const SERVER = "http://serveur.example:8080/v1";

function storedSettings(choice: "yes" | "no") {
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

function imageMaterial(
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

function bytesOf(length: number): number[] {
  return Array.from({ length }, (_, index) => index % 251);
}

function chatOptions(
  folderImages: FolderImageStore | undefined,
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

function readTool() {
  return buildReadFolderMaterialTool({ getFolderFilter: () => null } as any);
}

function expectNoImageData(result: unknown, store?: FolderImageStore) {
  const serialized = JSON.stringify(result);
  expect(result).not.toHaveProperty("contextText");
  expect(serialized).not.toContain("base64");
  expect(serialized.length).toBeLessThan(2_000);
  const stored = store?.get("appel-1");
  if (stored) {
    expect(serialized).not.toContain(stored.base64.slice(0, 64));
  }
}

describe("read_folder_material, images du dossier (issue 806)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getStoredAiProvider.mockResolvedValue({ base_url: SERVER });
    mocks.getStoredSettingValues.mockResolvedValue(storedSettings("yes"));
    mocks.loadFolderMaterial.mockResolvedValue(imageMaterial());
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(2_000),
    });
  });

  it("dépose une image lisible sous l'appel d'outil, sans base64 dans la sortie", async () => {
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store),
    );

    expect(result).toMatchObject({
      status: "ok",
      materialId: "mat-schema.png",
      filename: "schema.png",
      contentType: "image/png",
      readable: true,
      kind: "image",
    });
    expect(result.message).toContain("current turn only");
    expect(result.message).toContain("never write a link or a path");
    expectNoImageData(result, store);

    const stored = store.get("appel-1");
    expect(stored).toMatchObject({
      mimeType: "image/png",
      filename: "schema.png",
    });
    expect(getBase64ByteLength(stored!.base64)).toBe(2_000);
    expect(store.usedBytes).toBe(2_000);
  });

  it("reconnaît une image par son extension quand le type est vide", async () => {
    mocks.loadFolderMaterial.mockResolvedValue(
      imageMaterial("capture.PNG", ""),
    );
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-capture.PNG" },
      chatOptions(store),
    );

    expect(result).toMatchObject({ readable: true, kind: "image" });
    expect(store.get("appel-1")?.mimeType).toBe("image/png");
  });

  it.each([
    ["dessin.svg", "image/svg+xml"],
    ["photo.heic", "image/heic"],
    ["scan.tiff", ""],
  ])(
    "refuse un format d'image non géré (%s) sans le lire",
    async (filename, contentType) => {
      mocks.loadFolderMaterial.mockResolvedValue(
        imageMaterial(filename, contentType),
      );
      const store = new FolderImageStore();
      const result = await (readTool() as any).execute(
        { materialId: `mat-${filename}` },
        chatOptions(store),
      );

      expect(result).toMatchObject({
        status: "ok",
        readable: false,
        kind: "image",
      });
      expect(result.message).toContain("PNG, JPEG, GIF or WebP");
      expect(result.message).not.toContain("binary");
      expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
      expect(store.size).toBe(0);
    },
  );

  it("nomme le réglage quand le modèle ne lit pas les images, sans lire le fichier", async () => {
    mocks.getStoredSettingValues.mockResolvedValue(storedSettings("no"));
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store),
    );

    expect(result).toMatchObject({
      status: "ok",
      readable: false,
      kind: "image",
    });
    expect(result.message).toContain("The model reads images");
    expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
    expect(store.usedBytes).toBe(0);
  });

  it("traite une lecture des réglages impossible comme une image illisible, sans exception", async () => {
    mocks.getStoredSettingValues.mockRejectedValue(
      new Error("database is locked"),
    );
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store),
    );

    expect(result).toMatchObject({
      status: "ok",
      readable: false,
      kind: "image",
    });
    expect(result.message).toContain("could not be read");
    expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it.each([
    ["sans magasin", undefined, "appel-1"],
    ["sans identifiant d'appel", new FolderImageStore(), undefined],
  ])("répond sans exception %s", async (_label, store, toolCallId) => {
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store, toolCallId as string | undefined),
    );

    expect(result).toMatchObject({
      status: "ok",
      readable: false,
      kind: "image",
    });
    expect(result.message).toContain("cannot be attached");
    expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
    expect(store?.size ?? 0).toBe(0);
    expect(store?.usedBytes ?? 0).toBe(0);
  });

  it("répond sans exception quand l'outil est appelé avec le contexte seul", async () => {
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      {
        context: {
          currentSessionId: undefined,
          mentionedFolderPaths: ["Projets/Atelier"],
        },
      },
    );

    expect(result).toMatchObject({
      status: "ok",
      readable: false,
      kind: "image",
    });
  });

  it("refuse une image source de plus de 8 Mo et rend sa place", async () => {
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(8 * 1024 * 1024 + 1),
    });
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store),
    );

    expect(result).toMatchObject({
      status: "ok",
      readable: false,
      kind: "image",
    });
    expect(result.message).toContain("too large");
    expect(store.size).toBe(0);
    expect(store.usedBytes).toBe(0);
  });

  it("rend sa place quand l'image ne peut pas être réduite au budget", async () => {
    // Au-dessus de 128 Ko, l'image doit être recompressée ; sans canvas
    // (jsdom), la recompression échoue et l'image est refusée.
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(MAX_IMAGE_BYTES + 1),
    });
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store),
    );

    expect(result).toMatchObject({
      status: "ok",
      readable: false,
      kind: "image",
    });
    expectNoImageData(result);
    expect(store.size).toBe(0);
    expect(store.usedBytes).toBe(0);
  });

  it("rend sa place quand la lecture disque échoue", async () => {
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "error",
      error: "file not found",
    });
    const store = new FolderImageStore();
    const result = await (readTool() as any).execute(
      { materialId: "mat-schema.png" },
      chatOptions(store),
    );

    expect(result).toMatchObject({
      status: "error",
      message: "file not found",
    });
    expect(store.usedBytes).toBe(0);

    mocks.folderAttachmentRead.mockRejectedValue(new Error("ipc"));
    await expect(
      (readTool() as any).execute(
        { materialId: "mat-schema.png" },
        chatOptions(store),
      ),
    ).rejects.toThrow("ipc");
    expect(store.usedBytes).toBe(0);
  });

  /**
   * Douze lectures lancées ensemble ; la lecture disque ne répond qu'après
   * que toutes ont commencé : le budget doit être retenu avant l'attente.
   */
  async function readInParallel(imageBytes: number, announcedBytes: number) {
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

  it("accepte en parallèle les 10 images qui tiennent et refuse au nombre", async () => {
    const imageBytes = 60 * 1024;
    const { store, results } = await readInParallel(imageBytes, imageBytes);

    const accepted = results.filter((result) => result.readable === true);
    expect(accepted).toHaveLength(MAX_IMAGE_COUNT);
    expect(store.size).toBe(MAX_IMAGE_COUNT);
    expect(store.usedBytes).toBe(MAX_IMAGE_COUNT * imageBytes);
    const refused = results.filter((result) => result.readable === false);
    expect(refused).toHaveLength(12 - MAX_IMAGE_COUNT);
    for (const result of refused) {
      expect(result.message).toContain("10 images");
      expect(result.message).not.toContain("768 KB");
    }
  });

  it("refuse au budget de 768 Ko quand il s'épuise avant le nombre, en parallèle", async () => {
    const imageBytes = 100 * 1024;
    const { store, results } = await readInParallel(imageBytes, imageBytes);

    const expectedAccepted = Math.floor(MAX_TOTAL_IMAGE_BYTES / imageBytes);
    const accepted = results.filter((result) => result.readable === true);
    expect(accepted).toHaveLength(expectedAccepted);
    expect(store.size).toBe(expectedAccepted);
    expect(store.usedBytes).toBe(expectedAccepted * imageBytes);
    expect(store.usedBytes).toBeLessThanOrEqual(MAX_TOTAL_IMAGE_BYTES);
    const refused = results.filter((result) => result.readable === false);
    expect(refused).toHaveLength(12 - expectedAccepted);
    // Le reste du budget (68 Ko) ne suffit pas à l'image suivante, qui
    // devrait être recompressée (impossible sous jsdom) ; les autres sont
    // refusées au budget d'octets, pas au nombre.
    const byBytes = refused.filter((result) =>
      result.message.includes("768 KB"),
    );
    expect(byBytes.length).toBeGreaterThan(0);
    for (const result of byBytes) {
      expect(result.message).not.toContain("10 images");
    }
    for (const result of refused) {
      expect(result.message).toMatch(/768 KB|could not be reduced/);
    }
  });

  it("agrandit la réservation quand le fichier est plus lourd qu'annoncé", async () => {
    const imageBytes = 50 * 1024;
    const { store, results } = await readInParallel(imageBytes, 1_000);

    // Réservées à 1 000 octets chacune, les dix premières grandissent
    // une à une tant que le budget le permet.
    const expectedAccepted = Math.min(
      MAX_IMAGE_COUNT,
      Math.floor(MAX_TOTAL_IMAGE_BYTES / imageBytes),
    );
    expect(results.filter((r) => r.readable === true)).toHaveLength(
      expectedAccepted,
    );
    expect(store.usedBytes).toBe(expectedAccepted * imageBytes);
    expect(store.usedBytes).toBeLessThanOrEqual(MAX_TOTAL_IMAGE_BYTES);
  });

  it("refuse la onzième image du tour", async () => {
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(500),
    });
    const store = new FolderImageStore();
    const tool = readTool() as any;
    const results = [];
    for (let index = 0; index <= MAX_IMAGE_COUNT; index += 1) {
      results.push(
        await tool.execute(
          { materialId: "mat-schema.png" },
          chatOptions(store, `appel-${index}`),
        ),
      );
    }

    expect(results.slice(0, MAX_IMAGE_COUNT).every((r) => r.readable)).toBe(
      true,
    );
    expect(results[MAX_IMAGE_COUNT]).toMatchObject({
      readable: false,
      kind: "image",
    });
    expect(store.size).toBe(MAX_IMAGE_COUNT);
    expect(mocks.folderAttachmentRead).toHaveBeenCalledTimes(MAX_IMAGE_COUNT);
  });

  it("laisse les fichiers binaires non image sur le message habituel", async () => {
    mocks.loadFolderMaterial.mockResolvedValue({
      id: "mat-zip",
      filename: "archive.zip",
      contentType: "application/zip",
      sizeBytes: 10,
      relativePath: "materials/archive.zip",
    });
    const result = await (readTool() as any).execute(
      { materialId: "mat-zip" },
      chatOptions(new FolderImageStore()),
    );

    expect(result).toMatchObject({ status: "ok", readable: false });
    expect(result).not.toHaveProperty("kind");
    expect(result.message).toContain("binary");
    expect(mocks.getStoredSettingValues).not.toHaveBeenCalled();
  });
});
