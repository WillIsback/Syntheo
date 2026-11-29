import { describe, expect, it } from "vitest";

import {
  detectImageMimeType,
  imageMimeTypeForFile,
  looksLikeImage,
} from "./image-budget";

describe("imageMimeTypeForFile", () => {
  it("rend le type géré d'après l'extension, quelle que soit la casse", () => {
    expect(imageMimeTypeForFile(null, "schema.PNG")).toBe("image/png");
    expect(imageMimeTypeForFile("", "photo.jpg")).toBe("image/jpeg");
    expect(imageMimeTypeForFile(undefined, "dossier/plan.webp")).toBe(
      "image/webp",
    );
  });

  it("se replie sur le type de contenu quand le nom n'a pas d'extension", () => {
    expect(imageMimeTypeForFile("image/gif", "capture")).toBe("image/gif");
    expect(imageMimeTypeForFile("IMAGE/JPG; q=1", "capture")).toBe(
      "image/jpeg",
    );
  });

  it("refuse les formats d'image non gérés", () => {
    expect(imageMimeTypeForFile("image/svg+xml", "logo.svg")).toBeNull();
    expect(imageMimeTypeForFile("image/png", "scan.heic")).toBeNull();
    expect(imageMimeTypeForFile("image/tiff", "scan")).toBeNull();
  });

  it("refuse un fichier qui n'est pas une image", () => {
    expect(
      imageMimeTypeForFile("application/pdf", "compte-rendu.pdf"),
    ).toBeNull();
    expect(imageMimeTypeForFile(null, null)).toBeNull();
  });
});

describe("looksLikeImage", () => {
  it("reconnaît une image gérée ou non", () => {
    expect(looksLikeImage(null, "schema.png")).toBe(true);
    expect(looksLikeImage(null, "logo.SVG")).toBe(true);
    expect(looksLikeImage(null, "scan.heic")).toBe(true);
    expect(looksLikeImage("image/bmp", "capture")).toBe(true);
  });

  it("écarte un fichier qui n'est pas une image", () => {
    expect(looksLikeImage("application/pdf", "compte-rendu.pdf")).toBe(false);
    expect(looksLikeImage("text/plain", "notes.txt")).toBe(false);
    expect(looksLikeImage(null, ".png")).toBe(false);
    expect(looksLikeImage(undefined, undefined)).toBe(false);
  });
});

describe("detectImageMimeType (issue 806)", () => {
  const ascii = (text: string) =>
    Array.from(text, (char) => char.charCodeAt(0));

  it("reconnaît les formats gérés à leurs premiers octets", () => {
    expect(
      detectImageMimeType([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
    ).toBe("image/png");
    expect(detectImageMimeType([0xff, 0xd8, 0xff, 0xdb, 0])).toBe("image/jpeg");
    expect(detectImageMimeType(ascii("GIF87a..."))).toBe("image/gif");
    expect(detectImageMimeType(ascii("GIF89a..."))).toBe("image/gif");
    expect(detectImageMimeType(ascii("RIFF\x10\x27\0\0WEBPVP8 "))).toBe(
      "image/webp",
    );
  });

  it("écarte un contenu vide, tronqué ou d'un autre format", () => {
    expect(detectImageMimeType([])).toBeNull();
    expect(detectImageMimeType([0x89, 0x50, 0x4e, 0x47])).toBeNull();
    expect(detectImageMimeType(ascii("Ceci n'est pas une image"))).toBeNull();
    expect(detectImageMimeType(ascii("RIFF\x10\x27\0\0WAVEfmt "))).toBeNull();
    expect(
      detectImageMimeType([0, 0, 0, 0x18, ...ascii("ftypheic")]),
    ).toBeNull();
    expect(detectImageMimeType(ascii("<svg xmlns="))).toBeNull();
  });

  it("écarte les signatures tronquées, un AVI et un PNG précédé d'un BOM", () => {
    expect(detectImageMimeType([0xff, 0xd8])).toBeNull();
    expect(detectImageMimeType(ascii("GIF8"))).toBeNull();
    expect(detectImageMimeType(ascii("GIF89"))).toBeNull();
    expect(detectImageMimeType(ascii("RIFF\x10\x27\0\0WEB"))).toBeNull();
    expect(detectImageMimeType(ascii("RIFF\x10\x27\0\0AVI LIST"))).toBeNull();
    expect(
      detectImageMimeType([
        0xef, 0xbb, 0xbf, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]),
    ).toBeNull();
  });
});
