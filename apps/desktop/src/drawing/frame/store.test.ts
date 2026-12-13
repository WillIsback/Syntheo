import { describe, expect, it, vi } from "vitest";

import type { SketchScene } from "../sketch/scene";
import {
  drawingAlt,
  type DrawingStoreDeps,
  loadDrawingScene,
  saveDrawing,
} from "./store";

const scene: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    {
      id: "t1",
      type: "text",
      ink: "green",
      x: 1,
      y: 1,
      text: "Postes testeurs",
    },
  ],
};

function deps(overrides: Partial<DrawingStoreDeps> = {}): DrawingStoreDeps {
  const files = new Map<string, Uint8Array>();
  return {
    save: vi.fn(
      async (_session: string, data: Uint8Array, filename: string) => {
        files.set(filename, data);
        return { attachmentId: filename, path: `/s/${filename}` };
      },
    ),
    read: vi.fn(async (_session: string, id: string) => {
      const data = files.get(id);
      if (!data) throw new Error("absent");
      return data;
    }),
    remove: vi.fn(async () => {}),
    catalog: vi.fn(async () => {}),
    toSrc: (path: string) => `asset://${path}`,
    uuid: () => "u1",
    ...overrides,
  };
}

describe("saveDrawing", () => {
  it("enregistre le PNG et la scène, et renvoie les attributs de l'image", async () => {
    const d = deps();
    const attrs = await saveDrawing(d, "s1", {
      png: new Uint8Array([1, 2, 3]),
      scene,
      altPrefix: "Dessin",
    });
    expect(attrs).toEqual({
      src: "asset:///s/dessin-u1.png",
      attachmentId: "dessin-u1.png",
      drawingSceneId: "dessin-u1.scene.json",
      alt: "Dessin : Postes testeurs",
    });
    expect(d.catalog).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentId: "dessin-u1.png",
        contentType: "image/png",
        sizeBytes: 3,
      }),
    );
    expect(d.catalog).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentId: "dessin-u1.scene.json",
        contentType: "application/json",
      }),
    );
    const back = await loadDrawingScene(d, "s1", "dessin-u1.scene.json");
    expect(back).toEqual(scene);
  });

  it("retire les fichiers écrits si le catalogue échoue", async () => {
    const d = deps({
      catalog: vi.fn(async (input: { attachmentId: string }) => {
        if (input.attachmentId.endsWith(".json"))
          throw new Error("base occupée");
      }),
    });
    await expect(
      saveDrawing(d, "s1", {
        png: new Uint8Array([1]),
        scene,
        altPrefix: "Dessin",
      }),
    ).rejects.toThrow("base occupée");
    expect(d.remove).toHaveBeenCalledWith("s1", "dessin-u1.png");
    expect(d.remove).toHaveBeenCalledWith("s1", "dessin-u1.scene.json");
  });

  it("donne un texte alternatif court sans texte dans le croquis", async () => {
    const attrs = await saveDrawing(deps(), "s1", {
      png: new Uint8Array([1]),
      scene: { ...scene, elements: [] },
      altPrefix: "Dessin",
    });
    expect(attrs.alt).toBe("Dessin");
  });
});

describe("loadDrawingScene", () => {
  it("renvoie null pour une scène illisible ou absente", async () => {
    const d = deps();
    expect(await loadDrawingScene(d, "s1", "absente.scene.json")).toBeNull();
    await d.save(
      "s1",
      new TextEncoder().encode("{pas du json"),
      "x.scene.json",
    );
    expect(await loadDrawingScene(d, "s1", "x.scene.json")).toBeNull();
    await d.save(
      "s1",
      new TextEncoder().encode('{"version":9}'),
      "y.scene.json",
    );
    expect(await loadDrawingScene(d, "s1", "y.scene.json")).toBeNull();
  });
});

// QA 0.10.0-12 (point 4) : le texte de remplacement du croquis tient sur une
// ligne, même quand un texte du croquis en a plusieurs.
describe("texte de remplacement du croquis", () => {
  it("remplace les retours à la ligne par des espaces", () => {
    const alt = drawingAlt("Croquis", {
      version: 1,
      width: 680,
      height: 300,
      elements: [
        {
          id: "t",
          type: "text",
          ink: "green",
          x: 10,
          y: 10,
          text: "Depot\nTexas",
        },
      ],
    });
    expect(alt).not.toContain("\n");
    expect(alt).toContain("Depot Texas");
  });
});
