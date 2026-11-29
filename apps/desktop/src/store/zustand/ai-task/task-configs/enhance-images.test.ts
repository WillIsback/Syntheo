import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  collectEnhanceImageContext,
  collectEnhanceImages,
  collectImageReferences,
  getBase64ByteLength,
} from "./enhance-images";

const fsSyncMocks = vi.hoisted(() => ({
  attachmentList: vi.fn(),
  attachmentRead: vi.fn(),
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: fsSyncMocks,
}));

/** Pièces jointes PNG listées pour la session. */
function mockAttachments(ids: string[]) {
  fsSyncMocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: ids.map((attachmentId) => ({
      attachmentId,
      path: `/vault/sessions/session-1/attachments/${attachmentId}.png`,
      extension: "png",
      modifiedAt: "",
    })),
  });
}

describe("enhance image context", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fsSyncMocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: [
        {
          attachmentId: "diagram.png",
          path: "/vault/sessions/session-1/attachments/diagram.png",
          extension: "png",
          modifiedAt: "",
        },
        {
          attachmentId: "stale.png",
          path: "/vault/sessions/session-1/attachments/stale.png",
          extension: "png",
          modifiedAt: "",
        },
      ],
    });
    fsSyncMocks.attachmentRead.mockResolvedValue({
      status: "ok",
      data: [104, 101, 108, 108, 111],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reads only image attachments referenced by note JSON", async () => {
    const rawContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "image",
          attrs: {
            src: "asset://localhost/%2Fvault%2Fsessions%2Fsession-1%2Fattachments%2Fdiagram.png",
            attachmentId: "diagram.png",
          },
        },
      ],
    });

    const images = await collectEnhanceImageContext("session-1", rawContent);

    expect(images).toEqual([
      {
        base64: "aGVsbG8=",
        mimeType: "image/png",
        filename: "diagram.png",
        attachmentId: "diagram.png",
      },
    ]);
    expect(fsSyncMocks.attachmentRead).toHaveBeenCalledWith(
      "session-1",
      "diagram.png",
    );
  });

  it("extracts markdown image filenames from asset URLs", () => {
    expect(
      collectImageReferences(
        "![diagram](asset://localhost/%2Fvault%2Fsessions%2Fsession-1%2Fattachments%2Fdiagram.png)",
      ),
    ).toEqual([{ filename: "diagram.png" }]);
  });

  it("does not treat remote markdown images as local attachments", () => {
    expect(
      collectImageReferences("![diagram](https://example.com/diagram.png)"),
    ).toEqual([{ filename: undefined }]);
  });

  it("keeps base64 data URL images without reading attachments", async () => {
    const images = await collectEnhanceImageContext(
      "session-1",
      "![pasted](data:image/png;base64,abc123)",
    );

    expect(images).toEqual([{ base64: "abc123", mimeType: "image/png" }]);
    expect(fsSyncMocks.attachmentList).not.toHaveBeenCalled();
  });

  it("skips oversized base64 data URL images when compression is unavailable", async () => {
    const oversized = "a".repeat(350 * 1024);

    const images = await collectEnhanceImageContext(
      "session-1",
      `![pasted](data:image/png;base64,${oversized})`,
    );

    expect(images).toEqual([]);
    expect(fsSyncMocks.attachmentList).not.toHaveBeenCalled();
  });

  it("compresses oversized base64 data URL images into budget", async () => {
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(
      (tagName: string, options?: ElementCreationOptions) => {
        if (tagName !== "canvas") {
          return originalCreateElement(tagName, options);
        }

        return {
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toDataURL: () => "data:image/jpeg;base64,aGVsbG8=",
        } as unknown as HTMLCanvasElement;
      },
    );
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({
        width: 2400,
        height: 1600,
        close: vi.fn(),
      })),
    );

    const images = await collectEnhanceImageContext(
      "session-1",
      `![pasted](data:image/png;base64,${"a".repeat(350 * 1024)})`,
    );

    expect(images).toEqual([
      { base64: "aGVsbG8=", mimeType: "image/jpeg", filename: undefined },
    ]);
  });

  // Issue 804 : une capture d'écran dépasse presque toujours 128 Ko ; son
  // identifiant de pièce jointe doit survivre à la recompression.
  it("keeps the attachment identifier of a compressed attachment image", async () => {
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(
      (tagName: string, options?: ElementCreationOptions) => {
        if (tagName !== "canvas") {
          return originalCreateElement(tagName, options);
        }

        return {
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toDataURL: () => "data:image/jpeg;base64,aGVsbG8=",
        } as unknown as HTMLCanvasElement;
      },
    );
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 2400, height: 1600, close: vi.fn() })),
    );
    fsSyncMocks.attachmentRead.mockResolvedValue({
      status: "ok",
      data: Array.from({ length: 200 * 1024 }, () => 7),
    });

    const images = await collectEnhanceImageContext(
      "session-1",
      JSON.stringify({
        type: "doc",
        content: [{ type: "image", attrs: { attachmentId: "diagram.png" } }],
      }),
    );

    expect(images).toEqual([
      {
        base64: "aGVsbG8=",
        mimeType: "image/jpeg",
        filename: "diagram.png",
        attachmentId: "diagram.png",
      },
    ]);
  });

  it("keeps image context within the aggregate byte budget", async () => {
    const image = "a".repeat(170 * 1024);

    const images = await collectEnhanceImageContext(
      "session-1",
      [
        `![one](data:image/png;base64,${image})`,
        `![two](data:image/png;base64,${image})`,
        `![three](data:image/png;base64,${image})`,
        `![four](data:image/png;base64,${image})`,
        `![five](data:image/png;base64,${image})`,
        `![six](data:image/png;base64,${image})`,
        `![seven](data:image/png;base64,${image})`,
      ].join("\n"),
    );

    expect(images).toHaveLength(6);
  });

  it("samples image context across the full note when over the image count cap", async () => {
    const images = await collectEnhanceImageContext(
      "session-1",
      Array.from(
        { length: 20 },
        (_, index) =>
          `![image-${index}](data:image/png;base64,image${String(index).padStart(2, "0")})`,
      ).join("\n"),
    );

    expect(images).toEqual(
      [0, 2, 4, 6, 8, 11, 13, 15, 17, 19].map((index) => ({
        base64: `image${String(index).padStart(2, "0")}`,
        mimeType: "image/png",
      })),
    );
    expect(fsSyncMocks.attachmentList).not.toHaveBeenCalled();
  });

  // Issue 804 : dix pièces jointes citées par le mémo du transcript puis par
  // la note. Le plafond d'images est atteint avant de croiser les doublons ;
  // chaque image garde pourtant ses deux références, pour que le texte de la
  // note porte son rang.
  it("keeps every reference of an attachment cited twice, even at the image count cap", async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `capture-${index}`);
    fsSyncMocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: ids.map((attachmentId) => ({
        attachmentId,
        path: `/vault/sessions/session-1/attachments/${attachmentId}.png`,
        extension: "png",
        modifiedAt: "",
      })),
    });
    const references = ids.map((attachmentId) => ({ attachmentId }));

    const images = await collectEnhanceImages("session-1", [
      ...references,
      ...references,
    ]);

    expect(images.map(({ image }) => image.attachmentId)).toEqual(ids);
    expect(
      images.map(({ indexes }) => [...indexes].sort((a, b) => a - b)),
    ).toEqual(ids.map((_, index) => [index, index + 10]));
    expect(fsSyncMocks.attachmentRead).toHaveBeenCalledTimes(10);
  });

  // Issue 804 : au plafond, une onzième pièce jointe distincte n'est ni lue
  // ni jointe, et sa référence ne reçoit aucun rang. L'échantillonnage garde
  // les références 0 à 4 et 6 à 10 : la référence 5 passe en dernier.
  it("neither reads nor ranks an eleventh distinct attachment past the image count cap", async () => {
    const ids = Array.from({ length: 11 }, (_, index) => `capture-${index}`);
    fsSyncMocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: ids.map((attachmentId) => ({
        attachmentId,
        path: `/vault/sessions/session-1/attachments/${attachmentId}.png`,
        extension: "png",
        modifiedAt: "",
      })),
    });

    const images = await collectEnhanceImages(
      "session-1",
      ids.map((attachmentId) => ({ attachmentId })),
    );

    expect(images.map(({ image }) => image.attachmentId)).toEqual(
      ids.filter((id) => id !== "capture-5"),
    );
    expect(images.flatMap(({ indexes }) => indexes)).not.toContain(5);
    expect(fsSyncMocks.attachmentRead).toHaveBeenCalledTimes(10);
    expect(fsSyncMocks.attachmentRead).not.toHaveBeenCalledWith(
      "session-1",
      "capture-5",
    );
  });

  // Issue 804 : au plafond, la boucle continue pour relever les doublons,
  // mais une image en data URL lue après le plafond n'est pas jointe.
  // L'échantillonnage fait passer la référence 5 (la data URL) en dernier.
  it("does not attach a data URL image read past the image count cap", async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `capture-${index}`);
    mockAttachments(ids);
    const references = ids.map((attachmentId) => ({ attachmentId }));

    const images = await collectEnhanceImages("session-1", [
      ...references.slice(0, 5),
      { dataUrl: { base64: "abc123", mimeType: "image/png" } },
      ...references.slice(5),
    ]);

    expect(images.map(({ image }) => image.attachmentId)).toEqual(ids);
    expect(images.flatMap(({ indexes }) => indexes)).not.toContain(5);
  });

  // Issue 804 : une image est rangée à sa première référence, doublon
  // compris. La pièce jointe « doublon » est jointe par la référence 10
  // (échantillonnée), puis retrouvée à la référence 5 (lue en dernier) :
  // elle prend le sixième rang, pas le dernier.
  it("orders an image by its first reference, duplicate included", async () => {
    const ids = Array.from({ length: 9 }, (_, index) => `capture-${index}`);
    mockAttachments([...ids, "doublon"]);
    const references = ids.map((attachmentId) => ({ attachmentId }));
    const duplicate = { attachmentId: "doublon" };

    const images = await collectEnhanceImages("session-1", [
      ...references.slice(0, 5),
      duplicate,
      ...references.slice(5),
      duplicate,
    ]);

    expect(images.map(({ image }) => image.attachmentId)).toEqual([
      ...ids.slice(0, 5),
      "doublon",
      ...ids.slice(5),
    ]);
    expect(images[5].indexes).toEqual([10, 5]);
    expect(fsSyncMocks.attachmentRead).toHaveBeenCalledTimes(10);
  });

  // Issue 804 : une pièce jointe illisible n'est pas jointe ; sa seconde
  // référence ne la relit pas et ne reçoit aucun rang.
  it("neither reads again nor ranks a second reference to an unreadable attachment", async () => {
    mockAttachments(["illisible", "capture"]);
    fsSyncMocks.attachmentRead.mockImplementation(
      async (_session: string, attachmentId: string) =>
        attachmentId === "illisible"
          ? { status: "error", error: "lecture impossible" }
          : { status: "ok", data: [104, 101, 108, 108, 111] },
    );

    const images = await collectEnhanceImages("session-1", [
      { attachmentId: "illisible" },
      { attachmentId: "capture" },
      { attachmentId: "illisible" },
    ]);

    expect(images).toEqual([
      {
        indexes: [1],
        image: expect.objectContaining({ attachmentId: "capture" }),
      },
    ]);
    expect(fsSyncMocks.attachmentRead).toHaveBeenCalledTimes(2);
  });

  it("does not read an attachment again for a node that already has a data URL", async () => {
    const rawContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "image",
          attrs: {
            src: "data:image/png;base64,abc123",
            attachmentId: "diagram.png",
          },
        },
      ],
    });

    const images = await collectEnhanceImageContext("session-1", rawContent);

    // Issue 804 : l'identifiant vient alors de la référence, pour que le
    // repère « [Image N] » de la synthèse désigne cette pièce jointe ; il
    // n'est gardé que si la session connaît cette pièce jointe.
    expect(images).toEqual([
      { base64: "abc123", mimeType: "image/png", attachmentId: "diagram.png" },
    ]);
    expect(fsSyncMocks.attachmentList).toHaveBeenCalledWith("session-1");
    expect(fsSyncMocks.attachmentRead).not.toHaveBeenCalled();
  });

  // Issue 804 : un identifiant que la session ne liste pas n'est jamais
  // repris ; l'image part au modèle comme avant, sans identifiant, et son
  // repère sera retiré de la synthèse.
  it("drops the identifier of a data URL image the session does not list", async () => {
    const rawContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "image",
          attrs: {
            src: "data:image/png;base64,abc123",
            attachmentId: "inconnu.png",
          },
        },
      ],
    });

    const images = await collectEnhanceImageContext("session-1", rawContent);

    expect(images).toEqual([{ base64: "abc123", mimeType: "image/png" }]);
    expect(fsSyncMocks.attachmentRead).not.toHaveBeenCalled();
  });

  it("drops the identifier of a data URL image when the attachments cannot be listed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fsSyncMocks.attachmentList.mockResolvedValue({
      status: "error",
      error: "liste indisponible",
    });
    const rawContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "image",
          attrs: {
            src: "data:image/png;base64,abc123",
            attachmentId: "diagram.png",
          },
        },
      ],
    });

    const images = await collectEnhanceImageContext("session-1", rawContent);

    expect(images).toEqual([{ base64: "abc123", mimeType: "image/png" }]);
  });

  it("computes decoded base64 byte length before applying the data URL cap", () => {
    expect(getBase64ByteLength("aGVsbG8=")).toBe(5);
    expect(getBase64ByteLength("YW55IGNhcm5hbCBwbGVhcw==")).toBe(16);
  });
});
