import type { LanguageModel } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadDiagramFile: vi.fn(),
  loadDrawingScene: vi.fn(),
  cleanUpSketch: vi.fn(),
  produceDiagram: vi.fn(),
  listAttachmentDates: vi.fn(),
}));
vi.mock("./diagram-file", () => ({
  loadDiagramFile: mocks.loadDiagramFile,
  layoutOptionsFor: () => ({ fake: "options" }),
  loadDiagramFonts: async () => {},
}));
vi.mock("../diagram/edit-scene", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../diagram/edit-scene")>()),
  restyleScene: (scene: object) => ({ ...scene, restyled: true }),
}));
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
  saveEditedDiagram,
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
  summary: async () => "## Décisions\n- Pilote en mars.",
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

  // Spec § 12.3 et 12.8 (issue 971) : langue de la réunion et consigne de
  // l'utilisateur. Banc 12c : plus d'image du croquis pour cette passe, même
  // quand le modèle lit les images (il tourne alors à vide).
  it("passes the meeting language and the user request, never the sketch image", async () => {
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 10,
      height: 10,
      elements: [],
    });
    mocks.cleanUpSketch.mockResolvedValue(MODEL_LAYER);
    const read = vi.fn();
    await regenerateDiagram(
      {
        ...context,
        deps: { read } as never,
        meeting: async () => ({ note: "", transcripts: [], language: "fr" }),
      },
      {
        model: { provider: "custom.chat" } as LanguageModel,
        sketch: SKETCH,
        instruction: "Ajoute la livraison.",
      },
    );
    expect(read).not.toHaveBeenCalled();
    expect(mocks.cleanUpSketch.mock.calls[0][0]).toMatchObject({
      language: "fr",
      instruction: "Ajoute la livraison.",
    });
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

// Issue 983 (spec validée par William) : durée de vie des retouches.
describe("retouches à la main", () => {
  const EDITS = {
    renamed: { a: { label: "Postes du pilote" } },
    removed: ["b"],
    moved: true,
  };

  it("« Style » garde les positions : la scène retouchée est retaillée, pas remise en page", async () => {
    mocks.loadDiagramFile.mockResolvedValue({
      model: MODEL_LAYER,
      scene: { type: "flux", style: null, width: 680 },
      look: { style: "diagramme", labelFont: "geist" },
      edits: EDITS,
    });
    await relayoutDiagram(context, {
      diagramSceneId: "schema-1.scene.json",
      sketch: SKETCH,
      style: "tableau",
    });
    expect(mocks.produceDiagram).toHaveBeenCalledWith(
      expect.objectContaining({
        model: MODEL_LAYER,
        scene: expect.objectContaining({ restyled: true, style: "tableau" }),
        edits: EDITS,
      }),
    );
  });

  it("« Type » garde renommages et suppressions, pas les déplacements", async () => {
    mocks.loadDiagramFile.mockResolvedValue({
      model: MODEL_LAYER,
      scene: { type: "flux", style: null },
      edits: EDITS,
    });
    await relayoutDiagram(context, {
      diagramSceneId: "schema-1.scene.json",
      sketch: SKETCH,
      type: "processus",
    });
    const call = mocks.produceDiagram.mock.calls[0]![0];
    expect(call.scene).toBeUndefined();
    expect(call.type).toBe("processus");
    expect(call.edits).toEqual({ ...EDITS, moved: false });
  });

  it("« Régénérer » réapplique renommages et suppressions", async () => {
    mocks.loadDrawingScene.mockResolvedValue({ version: 1, elements: [] });
    mocks.cleanUpSketch.mockResolvedValue(MODEL_LAYER);
    await regenerateDiagram(context, {
      model: {} as LanguageModel,
      sketch: SKETCH,
      edits: EDITS,
    });
    expect(mocks.produceDiagram.mock.calls[0]![0].edits).toEqual({
      ...EDITS,
      moved: false,
    });
  });

  // Issue 989 : le schéma suit la largeur du croquis agrandi.
  it("« Régénérer » met en page à la largeur du croquis agrandi", async () => {
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 900,
      height: 400,
      elements: [],
    });
    mocks.cleanUpSketch.mockResolvedValue(MODEL_LAYER);
    await regenerateDiagram(context, {
      model: { provider: "custom.chat" } as LanguageModel,
      sketch: SKETCH,
    });
    expect(mocks.produceDiagram.mock.calls[0]![0].look).toMatchObject({
      width: 900,
    });
  });

  it("« Type » garde la largeur enregistrée du schéma", async () => {
    mocks.loadDiagramFile.mockResolvedValue({
      model: MODEL_LAYER,
      scene: { type: "flux", style: null },
      look: { style: "diagramme", labelFont: "geist", width: 900 },
    });
    await relayoutDiagram(context, {
      diagramSceneId: "schema-1.scene.json",
      sketch: SKETCH,
      type: "organigramme",
    });
    expect(mocks.produceDiagram.mock.calls[0]![0].look).toMatchObject({
      width: 900,
    });
  });

  it("enregistre la scène retouchée, dans le style et la police du fichier", async () => {
    const file = {
      model: MODEL_LAYER,
      scene: { type: "flux", style: "tableau" },
      look: { style: "tableau", labelFont: "kalam" },
    };
    const scene = { type: "flux", style: "tableau", edited: true };
    await saveEditedDiagram(context, {
      file: file as never,
      scene: scene as never,
      model: MODEL_LAYER,
      edits: EDITS,
      sketch: SKETCH,
    });
    expect(mocks.produceDiagram).toHaveBeenCalledWith(
      expect.objectContaining({
        model: MODEL_LAYER,
        scene,
        edits: EDITS,
        look: { forced: "tableau", style: "tableau", labelFont: "kalam" },
        sketch: SKETCH,
      }),
    );
  });
});
