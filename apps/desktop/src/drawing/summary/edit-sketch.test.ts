import { beforeEach, describe, expect, it, vi } from "vitest";

// « Modifier le croquis » sous le schéma de la synthèse (choix de William,
// 2026-12-13 : sur place) : le croquis modifié est enregistré, remplace
// l'ancien dans Mes notes, puis le schéma est refait à partir de lui.
const mocks = vi.hoisted(() => ({
  saveDrawing: vi.fn(),
  regenerateDiagram: vi.fn(),
}));
vi.mock("../frame/store", () => ({ saveDrawing: mocks.saveDrawing }));
vi.mock("./figure-actions", () => ({
  regenerateDiagram: mocks.regenerateDiagram,
}));

import { editSketchInSummary, replaceSketchInDocument } from "./edit-sketch";

const saved = {
  src: "asset://dessin-2.png",
  attachmentId: "dessin-2.png",
  drawingSceneId: "dessin-2.scene.json",
  alt: "Dessin : Atlas",
};

beforeEach(() => vi.clearAllMocks());

describe("remplacer le croquis dans Mes notes", () => {
  it("remplace chaque image de l'ancien croquis, garde le reste", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Avant" }] },
        {
          type: "image",
          attrs: {
            attachmentId: "dessin-1.png",
            drawingSceneId: "dessin-1.scene.json",
            editorWidth: 80,
          },
        },
        { type: "image", attrs: { attachmentId: "photo.png" } },
      ],
    };
    const next = JSON.parse(
      replaceSketchInDocument(JSON.stringify(doc), "dessin-1.png", saved)!,
    );
    expect(next.content[1].attrs).toEqual({ ...saved, editorWidth: 80 });
    expect(next.content[2].attrs).toEqual({ attachmentId: "photo.png" });
    expect(next.content[0]).toEqual(doc.content[0]);
  });

  it("ne rend rien si le croquis n'y est pas, ou si la note est illisible", () => {
    expect(
      replaceSketchInDocument('{"type":"doc","content":[]}', "x.png", saved),
    ).toBeNull();
    expect(replaceSketchInDocument("pas du JSON", "x.png", saved)).toBeNull();
  });
});

describe("modifier le croquis depuis la synthèse", () => {
  const context = { deps: {}, sessionId: "s1" } as never;
  const input = {
    model: {} as never,
    old: { attachmentId: "dessin-1.png", sceneId: "dessin-1.scene.json" },
    scene: { version: 1, width: 680, height: 300, elements: [] } as never,
    png: new Uint8Array([1]),
    altPrefix: "Dessin",
    forced: null,
  };

  it("enregistre, met à jour Mes notes, puis refait le schéma depuis le nouveau croquis", async () => {
    mocks.saveDrawing.mockResolvedValue(saved);
    const diagram = {
      attachmentId: "schema-2.png",
      diagramSceneId: "schema-2.json",
    };
    mocks.regenerateDiagram.mockResolvedValue(diagram);
    const syncNotes = vi.fn(async () => {});

    const result = await editSketchInSummary(context, input, { syncNotes });

    expect(syncNotes).toHaveBeenCalledWith("dessin-1.png", saved);
    expect(mocks.regenerateDiagram).toHaveBeenCalledWith(context, {
      model: input.model,
      sketch: { attachmentId: "dessin-2.png", sceneId: "dessin-2.scene.json" },
      forced: null,
    });
    expect(result).toEqual({
      attrs: { ...diagram, sketchAttachmentId: "dessin-2.png" },
      regenerated: true,
    });
  });

  it("réapplique les retouches à la main au schéma refait (issue 983)", async () => {
    mocks.saveDrawing.mockResolvedValue(saved);
    mocks.regenerateDiagram.mockResolvedValue({ attachmentId: "schema-2.png" });
    const edits = { renamed: { a: { label: "Postes" } }, removed: [] };
    await editSketchInSummary(
      context,
      { ...input, edits },
      { syncNotes: vi.fn(async () => {}) },
    );
    expect(mocks.regenerateDiagram).toHaveBeenCalledWith(
      context,
      expect.objectContaining({ edits }),
    );
  });

  it("si le schéma échoue, garde l'ancien mais l'attache au nouveau croquis", async () => {
    mocks.saveDrawing.mockResolvedValue(saved);
    mocks.regenerateDiagram.mockResolvedValue(null);
    const result = await editSketchInSummary(context, input, {
      syncNotes: vi.fn(async () => {
        throw new Error("notes indisponibles");
      }),
    });
    expect(result).toEqual({
      attrs: {
        sketchAttachmentId: "dessin-2.png",
        drawingSceneId: "dessin-2.scene.json",
      },
      regenerated: false,
    });
  });
});
