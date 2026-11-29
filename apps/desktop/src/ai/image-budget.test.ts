import { describe, expect, it } from "vitest";

import { imageMimeTypeForFile, looksLikeImage } from "./image-budget";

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
