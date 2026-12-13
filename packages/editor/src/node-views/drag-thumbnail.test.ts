import { describe, expect, it, vi } from "vitest";

import { setDragThumbnail, thumbnailSize } from "./drag-thumbnail";

// Alpha 0.10.0-3, retour de William : glisser un dessin montrait une grande
// copie du dessin ; une petite vignette est plus agréable à déplacer.
describe("vignette de glisser d'une image", () => {
  it("réduit l'image à 96 px au plus sur son grand côté", () => {
    expect(thumbnailSize(1200, 600)).toEqual({ width: 96, height: 48 });
    expect(thumbnailSize(300, 900)).toEqual({ width: 32, height: 96 });
    expect(thumbnailSize(40, 20)).toEqual({ width: 40, height: 20 });
  });

  it("remplace l'image de glisser par la vignette, puis la retire", () => {
    vi.useFakeTimers();
    try {
      const img = document.createElement("img");
      Object.defineProperty(img, "naturalWidth", { value: 800 });
      Object.defineProperty(img, "naturalHeight", { value: 400 });
      Object.defineProperty(img, "complete", { value: true });
      const setDragImage = vi.fn();
      setDragThumbnail({ setDragImage } as unknown as DataTransfer, img);
      const [thumb, x, y] = setDragImage.mock.calls[0]!;
      expect((thumb as HTMLCanvasElement).width).toBe(96);
      expect((thumb as HTMLCanvasElement).height).toBe(48);
      expect([x, y]).toEqual([48, 24]);
      expect(document.body.contains(thumb as Node)).toBe(true);
      vi.runAllTimers();
      expect(document.body.contains(thumb as Node)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("laisse l'image par défaut si l'image n'est pas chargée", () => {
    const setDragImage = vi.fn();
    setDragThumbnail(
      { setDragImage } as unknown as DataTransfer,
      document.createElement("img"),
    );
    expect(setDragImage).not.toHaveBeenCalled();
  });
});
