import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  view: null as unknown,
  execute: vi.fn(),
  updateSession: vi.fn(async () => {}),
}));
vi.mock("../frame/drawing-targets", () => ({
  drawingTargetFor: () => mocks.view,
}));
vi.mock("~/db", () => ({ liveQueryClient: { execute: mocks.execute } }));
vi.mock("~/session/queries/sessions", () => ({
  updateSession: mocks.updateSession,
}));

import { syncSketchInNotes } from "./note-sync";

const next = {
  src: "asset://dessin-2.png",
  attachmentId: "dessin-2.png",
  drawingSceneId: "dessin-2.scene.json",
  alt: "Dessin",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.view = null;
});

describe("croquis modifié reporté dans Mes notes", () => {
  it("réécrit la note enregistrée quand les notes ne sont pas ouvertes", async () => {
    mocks.execute.mockResolvedValue([
      {
        body: JSON.stringify({
          type: "doc",
          content: [
            {
              type: "image",
              attrs: {
                attachmentId: "dessin-1.png",
                src: "asset://dessin-1.png",
                drawingSceneId: "dessin-1.scene.json",
                alt: "Dessin",
              },
            },
          ],
        }),
      },
    ]);
    // Le croquis remplacé est rendu, pour « Revenir au croquis précédent ».
    await expect(
      syncSketchInNotes("s1", "dessin-1.png", next),
    ).resolves.toEqual({
      attachmentId: "dessin-1.png",
      src: "asset://dessin-1.png",
      drawingSceneId: "dessin-1.scene.json",
      alt: "Dessin",
    });
    const [sessionId, changes] = mocks.updateSession.mock
      .calls[0] as unknown as [string, { raw_md: string }];
    expect(sessionId).toBe("s1");
    expect(JSON.parse(changes.raw_md).content[0].attrs).toEqual(next);
  });

  it("passe par l'éditeur des notes quand il est ouvert", async () => {
    const dispatch = vi.fn();
    const tr = {
      docChanged: false,
      setMeta: vi.fn(function (this: unknown) {
        return this;
      }),
      setNodeMarkup: vi.fn(function (this: { docChanged: boolean }) {
        this.docChanged = true;
        return this;
      }),
    };
    mocks.view = {
      state: {
        tr,
        doc: {
          descendants: (fn: (node: unknown, pos: number) => void) =>
            fn(
              {
                type: { name: "image" },
                attrs: { attachmentId: "dessin-1.png", editorWidth: 80 },
              },
              7,
            ),
        },
      },
      dispatch,
    };
    await syncSketchInNotes("s1", "dessin-1.png", next);
    expect(tr.setNodeMarkup).toHaveBeenCalledWith(7, undefined, {
      ...next,
      editorWidth: 80,
    });
    expect(dispatch).toHaveBeenCalledWith(tr);
    // Hors historique : Ctrl Z dans les notes ne défait pas ce report.
    expect(tr.setMeta).toHaveBeenCalledWith("addToHistory", false);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
