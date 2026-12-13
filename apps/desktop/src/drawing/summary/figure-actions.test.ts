import type { LanguageModel } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadDiagramFile: vi.fn(),
  loadDrawingScene: vi.fn(),
  cleanUpSketch: vi.fn(),
  produceDiagram: vi.fn(),
  listAttachmentDates: vi.fn(),
}));
vi.mock("./diagram-file", () => ({ loadDiagramFile: mocks.loadDiagramFile }));
vi.mock("../frame/store", () => ({
  loadDrawingScene: mocks.loadDrawingScene,
}));
vi.mock("../frame/attachment-io", () => ({
  listAttachmentDates: mocks.listAttachmentDates,
}));
vi.mock("../describe/pass", () => ({ cleanUpSketch: mocks.cleanUpSketch }));
vi.mock("./sketch-cleanups", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sketch-cleanups")>()),
  produceDiagram: mocks.produceDiagram,
}));

import {
  type FigureContext,
  regenerateDiagram,
  relayoutDiagram,
} from "./figure-actions";

const MODEL_LAYER = {
  type: "flux" as const,
  title: "",
  direction: "droite" as const,
  groups: [],
  nodes: [{ id: "a", label: "Postes", source: "croquis" as const }],
  links: [],
};

const context: FigureContext = {
  deps: {} as never,
  sessionId: "s",
  preferences: async () => ({ style: "diagramme", tableauFont: "kalam" }),
  labels: () => ({ kicker: "", legendSketch: "", legendAdded: "" }),
  meeting: async () => ({ note: "Pilote en mars.", transcripts: [] }),
};

const SKETCH = { attachmentId: "dessin-1.png", sceneId: "dessin-1.scene.json" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.produceDiagram.mockResolvedValue({ attachmentId: "schema-2.png" });
  mocks.listAttachmentDates.mockResolvedValue(new Map());
});

describe("relayoutDiagram", () => {
  it("keeps the model layer and the forced style, in another type", async () => {
    mocks.loadDiagramFile.mockResolvedValue({
      model: MODEL_LAYER,
      scene: { type: "flux", style: "tableau" },
    });

    await relayoutDiagram(context, {
      diagramSceneId: "schema-1.scene.json",
      sketch: SKETCH,
      type: "organigramme",
    });

    expect(mocks.produceDiagram).toHaveBeenCalledWith(
      expect.objectContaining({
        model: MODEL_LAYER,
        type: "organigramme",
        look: { forced: "tableau", style: "tableau", labelFont: "kalam" },
      }),
    );
    expect(mocks.cleanUpSketch).not.toHaveBeenCalled();
  });

  it("forces the chosen style for this diagram", async () => {
    mocks.loadDiagramFile.mockResolvedValue({
      model: MODEL_LAYER,
      scene: { type: "processus", style: null },
    });

    await relayoutDiagram(context, {
      diagramSceneId: "schema-1.scene.json",
      sketch: SKETCH,
      style: "tableau",
    });

    expect(mocks.produceDiagram.mock.calls[0][0]).toMatchObject({
      type: "processus",
      look: { forced: "tableau", style: "tableau" },
    });
  });

  it("gives up on an unreadable diagram file", async () => {
    mocks.loadDiagramFile.mockResolvedValue(null);
    expect(
      await relayoutDiagram(context, {
        diagramSceneId: "x",
        sketch: SKETCH,
        style: "tableau",
      }),
    ).toBeNull();
  });
});

describe("regenerateDiagram", () => {
  it("reads the current sketch scene and runs a new pass", async () => {
    const scene = { version: 1, width: 10, height: 10, elements: [] };
    mocks.loadDrawingScene.mockResolvedValue(scene);
    mocks.cleanUpSketch.mockResolvedValue(MODEL_LAYER);

    const next = await regenerateDiagram(context, {
      model: { provider: "custom.chat" } as LanguageModel,
      sketch: SKETCH,
    });

    expect(mocks.loadDrawingScene).toHaveBeenCalledWith(
      {},
      "s",
      "dessin-1.scene.json",
    );
    expect(mocks.cleanUpSketch.mock.calls[0][0]).toMatchObject({
      scene,
      note: "Pilote en mars.",
      providerId: "custom",
    });
    expect(next).toEqual({ attachmentId: "schema-2.png" });
  });

  // Spec § 12.3 et 12.8 (issue 971) : langue de la réunion, image du
  // croquis quand le modèle lit les images, consigne de l'utilisateur.
  it("passes the meeting language, the sketch image and the user request", async () => {
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 10,
      height: 10,
      elements: [],
    });
    mocks.cleanUpSketch.mockResolvedValue(MODEL_LAYER);
    const read = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));
    await regenerateDiagram(
      {
        ...context,
        deps: { read } as never,
        meeting: async () => ({
          note: "",
          transcripts: [],
          language: "fr",
          readsImages: true,
        }),
      },
      {
        model: { provider: "custom.chat" } as LanguageModel,
        sketch: SKETCH,
        instruction: "Ajoute la livraison.",
      },
    );
    expect(read).toHaveBeenCalledWith("s", "dessin-1.png");
    expect(mocks.cleanUpSketch.mock.calls[0][0]).toMatchObject({
      language: "fr",
      instruction: "Ajoute la livraison.",
      image: { base64: "iVBORw==", mimeType: "image/png" },
    });
  });

  it("sends no image when the model does not read images", async () => {
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 10,
      height: 10,
      elements: [],
    });
    mocks.cleanUpSketch.mockResolvedValue(MODEL_LAYER);
    const read = vi.fn();
    await regenerateDiagram(
      { ...context, deps: { read } as never },
      { model: { provider: "custom.chat" } as LanguageModel, sketch: SKETCH },
    );
    expect(read).not.toHaveBeenCalled();
    expect(mocks.cleanUpSketch.mock.calls[0][0].image).toBeUndefined();
  });

  it("returns null when the pass gives nothing", async () => {
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 10,
      height: 10,
      elements: [],
    });
    mocks.cleanUpSketch.mockResolvedValue(null);

    expect(
      await regenerateDiagram(context, {
        model: { provider: "custom.chat" } as LanguageModel,
        sketch: SKETCH,
      }),
    ).toBeNull();
    expect(mocks.produceDiagram).not.toHaveBeenCalled();
  });
});
