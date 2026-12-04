import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  folderAttachmentRead: vi.fn(),
  loadFolderMaterial: vi.fn(),
  getStoredSettingValues: vi.fn(),
  getStoredAiProvider: vi.fn(),
}));

// Durcissement de la branche image de read_folder_material (issue 806).
// Décision « le modèle lit les images » réelle : seuls les réglages
// enregistrés et l'adresse du serveur sont simulés.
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
  diskAttachmentId: (relativePath: string) =>
    relativePath.split("/").pop() ?? relativePath,
  loadFolderMaterial: mocks.loadFolderMaterial,
}));

// Recompression réelle par défaut ; un test la remplace (jsdom n'a pas de
// canvas) pour suivre le chemin d'une image réduite avec succès.
vi.mock("~/ai/image-budget", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/ai/image-budget")>();
  return {
    ...actual,
    prepareImageForBudget: vi.fn(actual.prepareImageForBudget),
  };
});

import { FolderImageStore } from "./folder-image-store";
import {
  bytesOf,
  chatOptions,
  expectNoImageData,
  imageMaterial,
  PNG_SIGNATURE,
  readInParallel,
  readTool,
  SERVER,
  storedSettings,
} from "./folder-materials-test-helpers";

import {
  bytesToBase64,
  getBase64ByteLength,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  prepareImageForBudget,
} from "~/ai/image-budget";

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));
const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0];
const GIF_HEADER = ascii("GIF89a");
const WEBP_HEADER = [...ascii("RIFF"), 0x10, 0x27, 0, 0, ...ascii("WEBP")];
const HEIC_HEADER = [0, 0, 0, 0x18, ...ascii("ftypheic")];

function textBytes(length: number): number[] {
  const line = ascii("Ceci n'est pas une image.\n");
  return Array.from({ length }, (_, index) => line[index % line.length]);
}

async function readImage(store: unknown, toolCallId?: string) {
  const options =
    toolCallId === undefined
      ? chatOptions(store)
      : chatOptions(store, toolCallId);
  return (readTool() as any).execute({ materialId: "mat-schema.png" }, options);
}

function expectRefused(
  result: any,
  store: FolderImageStore,
  text: string,
  data?: number[],
) {
  if (data && data.length > 0) {
    // Ni le début du fichier en base64, ni son texte brut.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(bytesToBase64(data.slice(0, 48)));
    expect(serialized).not.toContain(String.fromCharCode(...data.slice(0, 16)));
  }
  expect(result).toMatchObject({
    status: "ok",
    readable: false,
    kind: "image",
  });
  expect(result.message).toContain(text);
  expect(result.message).not.toContain("attached to the user's message");
  expectNoImageData(result, store);
  expect(store.size).toBe(0);
  expect(store.usedBytes).toBe(0);
}

describe("read_folder_material, contrôles d'une image du dossier (issue 806)", () => {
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

  it.each([
    ["taille annoncée nulle", 0],
    ["taille annoncée de 2 000 octets", 2_000],
  ])("refuse un fichier vide (%s) et rend sa place", async (_label, size) => {
    mocks.loadFolderMaterial.mockResolvedValue(
      imageMaterial("schema.png", "image/png", size),
    );
    mocks.folderAttachmentRead.mockResolvedValue({ status: "ok", data: [] });
    const store = new FolderImageStore();

    expectRefused(await readImage(store), store, "empty");
    expect(prepareImageForBudget).not.toHaveBeenCalled();
  });

  it.each([
    ["du texte renommé .png", textBytes(2_000)],
    ["une photo HEIC renommée .png", bytesOf(2_000, HEIC_HEADER)],
    ["du texte de plus de 128 Ko", textBytes(MAX_IMAGE_BYTES + 1)],
  ])(
    "refuse %s sur le contenu, sans parler de réduction",
    async (_label, data) => {
      mocks.folderAttachmentRead.mockResolvedValue({ status: "ok", data });
      const store = new FolderImageStore();
      const result = await readImage(store);

      expectRefused(
        result,
        store,
        "not a valid PNG, JPEG, GIF or WebP image",
        data,
      );
      expect(result.message).not.toContain("could not be reduced");
      expect(prepareImageForBudget).not.toHaveBeenCalled();
    },
  );

  // Choix : un format géré sous une autre extension (capture JPEG nommée
  // .png) reste lisible, envoyé sous le type lu dans ses premiers octets.
  it.each([
    ["un JPEG nommé .png", "schema.png", JPEG_HEADER, "image/jpeg"],
    ["un GIF nommé .png", "schema.png", GIF_HEADER, "image/gif"],
    ["un WebP nommé .png", "schema.png", WEBP_HEADER, "image/webp"],
    ["un PNG nommé .jpg", "photo.jpg", PNG_SIGNATURE, "image/png"],
  ])(
    "envoie %s sous le type de son contenu",
    async (_label, filename, header, expectedType) => {
      mocks.loadFolderMaterial.mockResolvedValue(
        imageMaterial(filename, "image/png"),
      );
      mocks.folderAttachmentRead.mockResolvedValue({
        status: "ok",
        data: bytesOf(2_000, header),
      });
      const store = new FolderImageStore();
      const result = await (readTool() as any).execute(
        { materialId: `mat-${filename}` },
        chatOptions(store),
      );

      expect(result).toMatchObject({ readable: true, kind: "image" });
      expect(store.get("appel-1")?.mimeType).toBe(expectedType);
      expect(store.usedBytes).toBe(2_000);
    },
  );

  it("dépose l'image recompressée sous son type et sa taille réelle", async () => {
    const announced = 200_000;
    mocks.loadFolderMaterial.mockResolvedValue(
      imageMaterial("schema.png", "image/png", announced),
    );
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(announced),
    });
    const store = new FolderImageStore();
    const compressed = bytesToBase64(bytesOf(50_000, JPEG_HEADER));
    let usedDuringPreparation = -1;
    vi.mocked(prepareImageForBudget).mockImplementationOnce(
      async (image, currentTotalBytes) => {
        usedDuringPreparation = store.usedBytes;
        expect(image.mimeType).toBe("image/png");
        expect(currentTotalBytes).toBe(MAX_TOTAL_IMAGE_BYTES - MAX_IMAGE_BYTES);
        return {
          base64: compressed,
          mimeType: "image/jpeg",
          filename: image.filename,
        };
      },
    );

    const result = await readImage(store);

    expect(result).toMatchObject({ readable: true, kind: "image" });
    expectNoImageData(result, store);
    // Réservé à 128 Ko pendant la recompression, puis ramené à la taille
    // réellement déposée.
    expect(usedDuringPreparation).toBe(MAX_IMAGE_BYTES);
    const stored = store.get("appel-1");
    expect(stored).toMatchObject({
      mimeType: "image/jpeg",
      filename: "schema.png",
    });
    expect(stored!.base64).toBe(compressed);
    expect(getBase64ByteLength(stored!.base64)).toBe(50_000);
    expect(store.usedBytes).toBe(50_000);
  });

  it.each([
    ["sans magasin", undefined, "appel-1"],
    ["avec un identifiant d'appel vide", new FolderImageStore(), ""],
    [
      "avec un magasin qui n'en est pas un",
      { reserve: () => ({ ok: true, reservation: { targetBytes: 1 } }) },
      "appel-1",
    ],
  ])(
    "ne lit ni les réglages ni le disque %s",
    async (_label, store, toolCallId) => {
      const result = await readImage(store, toolCallId);

      expect(result).toMatchObject({
        status: "ok",
        readable: false,
        kind: "image",
      });
      expect(result.message).toContain("cannot be attached");
      expect(result.message).not.toContain("The model reads images");
      expectNoImageData(result);
      expect(mocks.getStoredSettingValues).not.toHaveBeenCalled();
      expect(mocks.getStoredAiProvider).not.toHaveBeenCalled();
      expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
    },
  );

  it("refuse une image annoncée à plus de 8 Mo sans la lire", async () => {
    mocks.loadFolderMaterial.mockResolvedValue(
      imageMaterial("schema.png", "image/png", MAX_SOURCE_IMAGE_BYTES + 1),
    );
    const store = new FolderImageStore();

    expectRefused(await readImage(store), store, "too large");
    expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
    expect(mocks.getStoredSettingValues).not.toHaveBeenCalled();
  });

  it("refuse un fichier non image de plus de 8 Mo réels annoncé petit", async () => {
    const data = textBytes(MAX_SOURCE_IMAGE_BYTES + 1);
    mocks.folderAttachmentRead.mockResolvedValue({ status: "ok", data });
    const store = new FolderImageStore();

    expectRefused(await readImage(store), store, "too large", data);
    expect(prepareImageForBudget).not.toHaveBeenCalled();
  });

  it("recompresse un JPEG nommé .png de plus de 128 Ko sous le type lu", async () => {
    const size = MAX_IMAGE_BYTES + 10_000;
    mocks.loadFolderMaterial.mockResolvedValue(
      imageMaterial("schema.png", "image/png", size),
    );
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(size, JPEG_HEADER),
    });
    const compressed = bytesToBase64(bytesOf(40_000, JPEG_HEADER));
    vi.mocked(prepareImageForBudget).mockImplementationOnce(async (image) => ({
      base64: compressed,
      mimeType: "image/jpeg",
      filename: image.filename,
    }));
    const store = new FolderImageStore();

    expect(await readImage(store)).toMatchObject({ readable: true });
    expect(prepareImageForBudget).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: "image/jpeg" }),
      MAX_TOTAL_IMAGE_BYTES - MAX_IMAGE_BYTES,
    );
    expect(store.get("appel-1")?.mimeType).toBe("image/jpeg");
  });

  it.each([
    ["absente", undefined],
    ["négative", -5],
    ["NaN", Number.NaN],
  ])("lit une image dont la taille cataloguée est %s", async (_label, size) => {
    mocks.loadFolderMaterial.mockResolvedValue({
      ...imageMaterial(),
      sizeBytes: size,
    });
    const store = new FolderImageStore();

    expect(await readImage(store)).toMatchObject({ readable: true });
    expect(store.usedBytes).toBe(2_000);
    expect(store.get("appel-1")?.base64).toBe(bytesToBase64(bytesOf(2_000)));
  });

  it("lit une image annoncée à 8 Mo tout juste", async () => {
    mocks.loadFolderMaterial.mockResolvedValue(
      imageMaterial("schema.png", "image/png", MAX_SOURCE_IMAGE_BYTES),
    );
    const store = new FolderImageStore();

    expect(await readImage(store)).toMatchObject({ readable: true });
    expect(mocks.folderAttachmentRead).toHaveBeenCalledTimes(1);
  });
});

describe("read_folder_material, lectures parallèles (issue 806)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getStoredAiProvider.mockResolvedValue({ base_url: SERVER });
    mocks.getStoredSettingValues.mockResolvedValue(storedSettings("yes"));
  });

  it("accepte en parallèle les 10 images qui tiennent et refuse au nombre", async () => {
    const imageBytes = 60 * 1024;
    const { store, results } = await readInParallel(
      mocks,
      imageBytes,
      imageBytes,
    );

    const accepted = results.filter((result) => result.readable === true);
    expect(accepted).toHaveLength(MAX_IMAGE_COUNT);
    expect(store.size).toBe(MAX_IMAGE_COUNT);
    expect(store.usedBytes).toBe(MAX_IMAGE_COUNT * imageBytes);
    const refused = results.filter((result) => result.readable === false);
    expect(refused).toHaveLength(12 - MAX_IMAGE_COUNT);
    for (const result of refused) {
      expect(result.message).toContain("10 images");
      expect(result.message).not.toContain("768 KB");
      expectNoImageData(result);
    }
    // Les deux refusées au nombre ne lisent pas le disque.
    expect(mocks.folderAttachmentRead).toHaveBeenCalledTimes(MAX_IMAGE_COUNT);
  });

  it("refuse au budget de 768 Ko quand il s'épuise avant le nombre, en parallèle", async () => {
    const imageBytes = 100 * 1024;
    const { store, results } = await readInParallel(
      mocks,
      imageBytes,
      imageBytes,
    );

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
      expectNoImageData(result);
    }
    // Seule l'image qui a obtenu le reste du budget est lue en plus.
    expect(mocks.folderAttachmentRead).toHaveBeenCalledTimes(
      expectedAccepted + 1,
    );
  });

  it("agrandit la réservation quand le fichier est plus lourd qu'annoncé", async () => {
    const imageBytes = 50 * 1024;
    const { store, results } = await readInParallel(mocks, imageBytes, 1_000);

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
    expect(mocks.folderAttachmentRead).toHaveBeenCalledTimes(MAX_IMAGE_COUNT);
  });
});
