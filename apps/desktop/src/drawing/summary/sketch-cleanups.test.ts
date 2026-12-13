import type { LanguageModel } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cleanUpSketch: vi.fn(),
  draftDiagram: vi.fn(),
  buildDiagramScene: vi.fn(),
  renderDiagramPng: vi.fn(),
  saveDiagram: vi.fn(),
  placeDiagram: vi.fn(),
}));
vi.mock("../describe/pass", () => ({
  cleanUpSketch: mocks.cleanUpSketch,
  draftDiagram: mocks.draftDiagram,
}));
vi.mock("./diagram-file", () => ({
  buildDiagramScene: mocks.buildDiagramScene,
  renderDiagramPng: mocks.renderDiagramPng,
  saveDiagram: mocks.saveDiagram,
}));
vi.mock("./place-diagram", () => ({ placeDiagram: mocks.placeDiagram }));

import { useCleanupStatusStore } from "./cleanup-status";
import type { NoteSketch } from "./note-sketches";
import {
  finishSketchCleanups,
  releaseSketchCleanups,
  startSketchCleanups,
  takeSketchCleanups,
  transcriptAround,
} from "./sketch-cleanups";

const MODEL = { provider: "custom.chat" } as LanguageModel;

function sketch(id: string, strokes = 0): NoteSketch {
  return {
    sceneId: `${id}.scene.json`,
    attachmentId: `${id}.png`,
    scene: { version: 1, width: 100, height: 100, elements: [] },
    lines: ["rectangle r1 « Postes »"],
    strokes,
  };
}

const DIAGRAM = {
  type: "flux" as const,
  title: "",
  direction: "droite" as const,
  groups: [],
  nodes: [{ id: "postes", label: "Postes", source: "croquis" as const }],
  links: [],
};

function args(sketches: NoteSketch[]) {
  return {
    sketches,
    imageContext: [
      { attachmentId: "b.png", base64: "iVBOR", mimeType: "image/png" },
      { attachmentId: "a.png", base64: "iVBOR", mimeType: "image/png" },
    ],
    postMeetingMemo: "Pilote en mars.",
    transcripts: [],
    language: "fr",
  };
}

const states = () => useCleanupStatusStore.getState().states;

beforeEach(() => {
  vi.clearAllMocks();
  useCleanupStatusStore.setState({ states: {} });
  mocks.buildDiagramScene.mockResolvedValue({ type: "flux" });
  mocks.renderDiagramPng.mockResolvedValue(new Uint8Array([1]));
  mocks.saveDiagram.mockResolvedValue({
    attachmentId: "schema-1.png",
    diagramSceneId: "schema-1.scene.json",
    src: "asset://schema-1.png",
  });
  mocks.placeDiagram.mockResolvedValue(true);
  mocks.draftDiagram.mockReturnValue(null);
});

describe("transcriptAround", () => {
  const transcripts = [
    {
      startedAt: 1_000_000,
      endedAt: null,
      nowMs: null,
      segments: [
        { speaker: "Lina", text: "On commence.", startMs: 0 },
        { speaker: "Marc", text: "Deux postes.", startMs: 60_000 },
      ],
    },
  ];

  it("anchors on what had been said when the sketch was saved", () => {
    const { text, anchor } = transcriptAround(transcripts, 1_030_000);
    expect(text).toBe("Lina: On commence.\nMarc: Deux postes.");
    expect(anchor).toBe("Lina: On commence.".length);
  });

  it("falls back to the end without a date", () => {
    expect(transcriptAround(transcripts).anchor).toBeUndefined();
  });
});

describe("startSketchCleanups", () => {
  it("starts one pass per sketch, marked pending", () => {
    mocks.cleanUpSketch.mockReturnValue(new Promise(() => {}));
    const a = args([sketch("a"), sketch("b", 3)]);

    startSketchCleanups({ sessionId: "s", model: MODEL, args: a });

    expect(mocks.cleanUpSketch).toHaveBeenCalledTimes(2);
    expect(states()).toEqual({ "s:a.png": "pending", "s:b.png": "pending" });
    // Banc 12c : l'image jointe fait tourner le modèle à vide (4 000 jetons,
    // délai atteint) ; le squelette suffit, le PNG ne part plus.
    expect(mocks.cleanUpSketch.mock.calls[0][0].image).toBeUndefined();
    expect(mocks.cleanUpSketch.mock.calls[1][0].image).toBeUndefined();
    // La langue de la synthèse part avec chaque passe.
    expect(mocks.cleanUpSketch.mock.calls[0][0].language).toBe("fr");
    expect(mocks.cleanUpSketch.mock.calls[0][0].providerId).toBe("custom");
    expect(takeSketchCleanups(a)).toHaveLength(2);
    expect(takeSketchCleanups(a)).toHaveLength(0);
  });

  it("puts the sketches back to rest when the summary is not saved", () => {
    mocks.cleanUpSketch.mockReturnValue(new Promise(() => {}));
    const a = args([sketch("a")]);
    startSketchCleanups({ sessionId: "s", model: MODEL, args: a });

    releaseSketchCleanups("s", takeSketchCleanups(a));

    expect(states()).toEqual({});
  });
});

describe("finishSketchCleanups", () => {
  async function finish(results: (unknown | Error)[]) {
    results.forEach((result) =>
      result instanceof Error
        ? mocks.cleanUpSketch.mockRejectedValueOnce(result)
        : mocks.cleanUpSketch.mockResolvedValueOnce(result),
    );
    const a = args(results.map((_, i) => sketch(String.fromCharCode(97 + i))));
    startSketchCleanups({ sessionId: "s", model: MODEL, args: a });
    await finishSketchCleanups({
      deps: {} as never,
      sessionId: "s",
      enhancedNoteId: "note-1",
      jobs: takeSketchCleanups(a),
      preferences: async () => ({ style: "tableau", tableauFont: "geist" }),
      labels: () => ({ kicker: "", legendSketch: "", legendAdded: "" }),
    });
  }

  it("places each valid diagram over its sketch", async () => {
    await finish([DIAGRAM]);

    expect(mocks.buildDiagramScene).toHaveBeenCalledWith(
      DIAGRAM,
      { forced: null, style: "tableau", labelFont: "geist" },
      undefined,
    );
    expect(mocks.placeDiagram).toHaveBeenCalledWith({
      sessionId: "s",
      enhancedNoteId: "note-1",
      sketchAttachmentId: "a.png",
      attrs: {
        attachmentId: "schema-1.png",
        src: "asset://schema-1.png",
        alt: "Tidied-up diagram: Postes",
        diagramSceneId: "schema-1.scene.json",
        sketchAttachmentId: "a.png",
        drawingSceneId: "a.scene.json",
      },
    });
    expect(states()).toEqual({});
  });

  // Issue 989 : un croquis agrandi donne un schéma aussi large.
  it("lays out the diagram at the width of an enlarged sketch", async () => {
    mocks.cleanUpSketch.mockResolvedValueOnce(DIAGRAM);
    const wide = {
      ...sketch("a"),
      scene: { ...sketch("a").scene, width: 900 },
    };
    const a = args([wide]);
    startSketchCleanups({ sessionId: "s", model: MODEL, args: a });
    await finishSketchCleanups({
      deps: {} as never,
      sessionId: "s",
      enhancedNoteId: "note-1",
      jobs: takeSketchCleanups(a),
      preferences: async () => ({ style: "tableau", tableauFont: "geist" }),
      labels: () => ({ kicker: "", legendSketch: "", legendAdded: "" }),
    });
    expect(mocks.buildDiagramScene).toHaveBeenCalledWith(
      DIAGRAM,
      { forced: null, style: "tableau", labelFont: "geist", width: 900 },
      undefined,
    );
    expect(mocks.saveDiagram.mock.calls[0]![2]).toMatchObject({
      file: { look: { style: "tableau", labelFont: "geist", width: 900 } },
    });
  });

  it("keeps the sketch and flags the failure when nothing usable came back", async () => {
    await finish([null, new Error("serveur injoignable")]);

    expect(mocks.placeDiagram).not.toHaveBeenCalled();
    expect(states()).toEqual({ "s:a.png": "failed", "s:b.png": "failed" });
  });

  it("flags the failure when the diagram cannot be saved", async () => {
    mocks.saveDiagram.mockRejectedValueOnce(new Error("disque plein"));

    await finish([DIAGRAM]);

    expect(mocks.placeDiagram).not.toHaveBeenCalled();
    expect(states()).toEqual({ "s:a.png": "failed" });
  });
});

// Retour de William (alpha 0.10.0-4) : chargement optimiste. Le schéma tiré
// du squelette (code seul, instantané) remplace le croquis tout de suite ;
// celui du modèle le remplace ensuite, sans toucher à un schéma modifié.
describe("schéma provisoire", () => {
  const DRAFT = {
    ...DIAGRAM,
    nodes: [{ ...DIAGRAM.nodes[0]!, label: "Postes" }],
  };

  async function finishWith(result: Promise<unknown>) {
    mocks.draftDiagram.mockReturnValue(DRAFT);
    mocks.cleanUpSketch.mockReturnValueOnce(result);
    mocks.saveDiagram
      .mockResolvedValueOnce({
        attachmentId: "brouillon.png",
        diagramSceneId: "brouillon.scene.json",
        src: "asset://brouillon.png",
      })
      .mockResolvedValueOnce({
        attachmentId: "schema-1.png",
        diagramSceneId: "schema-1.scene.json",
        src: "asset://schema-1.png",
      });
    const a = args([sketch("a")]);
    startSketchCleanups({ sessionId: "s", model: MODEL, args: a });
    return finishSketchCleanups({
      deps: {} as never,
      sessionId: "s",
      enhancedNoteId: "note-1",
      jobs: takeSketchCleanups(a),
      preferences: async () => ({ style: "diagramme", tableauFont: "geist" }),
      labels: () => ({ kicker: "", legendSketch: "", legendAdded: "" }),
    });
  }

  it("pose le schéma du code tout de suite, puis celui du modèle par-dessus", async () => {
    let answer!: (value: unknown) => void;
    const done = finishWith(new Promise((resolve) => (answer = resolve)));
    await vi.waitFor(() => expect(mocks.placeDiagram).toHaveBeenCalledTimes(1));
    expect(mocks.placeDiagram.mock.calls[0]![0]).toMatchObject({
      sketchAttachmentId: "a.png",
      attrs: { attachmentId: "brouillon.png" },
    });
    expect(mocks.placeDiagram.mock.calls[0]![0].replaces).toBeUndefined();
    // Issue 984 : le schéma provisoire le dit dans son texte alternatif.
    expect(mocks.placeDiagram.mock.calls[0]![0].attrs.alt).toMatch(
      /^Provisional diagram/,
    );
    // Toujours en cours : le pied l'annonce.
    expect(states()).toEqual({ "s:a.png": "pending" });

    answer(DIAGRAM);
    await done;
    expect(mocks.placeDiagram).toHaveBeenCalledTimes(2);
    expect(mocks.placeDiagram.mock.calls[1]![0]).toMatchObject({
      attrs: { attachmentId: "schema-1.png" },
      replaces: "brouillon.scene.json",
    });
    expect(mocks.placeDiagram.mock.calls[1]![0].attrs.alt).toMatch(
      /^Tidied-up diagram/,
    );
    expect(states()).toEqual({});
  });

  // QA 0.10.0-6 (G1010) : le pied dit que le modèle n'a rien complété.
  it("garde le schéma du code si le modèle ne rend rien, et le dit", async () => {
    await finishWith(Promise.resolve(null));
    expect(mocks.placeDiagram).toHaveBeenCalledTimes(1);
    expect(states()).toEqual({ "s:a.png": "incomplete" });
  });
});
