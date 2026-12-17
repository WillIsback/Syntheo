import { closeHistory, history, undo } from "prosemirror-history";
import { Schema } from "prosemirror-model";
import { EditorState, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadSessionContentSnapshot: vi.fn(),
  applySessionContentCorrections: vi.fn(),
}));
vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));
vi.mock("~/session/content-mutations", () => ({
  applySessionContentCorrections: mocks.applySessionContentCorrections,
}));

import {
  placeDiagram,
  registerSummaryView,
  replaceSketchImages,
  unregisterSummaryView,
  withSketchScenes,
} from "./place-diagram";

const ATTRS = {
  attachmentId: "schema-1.png",
  src: "asset://localhost/schema-1.png",
  diagramSceneId: "schema-1.scene.json",
  sketchAttachmentId: "dessin-1.png",
  drawingSceneId: "dessin-1.scene.json",
};

const SUMMARY = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Architecture" }] },
    { type: "image", attrs: { attachmentId: "dessin-1.png" } },
    { type: "image", attrs: { attachmentId: "photo.png" } },
  ],
};

beforeEach(() => vi.clearAllMocks());

describe("replaceSketchImages", () => {
  it("turns the sketch image into the diagram, and nothing else", () => {
    const { doc, changed } = replaceSketchImages(
      SUMMARY,
      "dessin-1.png",
      ATTRS,
    );
    expect(changed).toBe(true);
    expect(doc.content?.[1]?.attrs).toEqual(ATTRS);
    expect(doc.content?.[2]).toBe(SUMMARY.content[2]);
    expect(doc.content?.[0]).toBe(SUMMARY.content[0]);
  });

  it("leaves a diagram already placed untouched", () => {
    const placed = replaceSketchImages(SUMMARY, "dessin-1.png", ATTRS).doc;
    const again = replaceSketchImages(placed, "dessin-1.png", {
      ...ATTRS,
      attachmentId: "schema-2.png",
    });
    expect(again.changed).toBe(false);
  });
});

describe("replaceSketchImages, schéma provisoire", () => {
  it("remplace le schéma provisoire qu'il a posé, et lui seul", () => {
    const placed = replaceSketchImages(SUMMARY, "dessin-1.png", ATTRS).doc;
    const final = {
      ...ATTRS,
      attachmentId: "schema-2.png",
      diagramSceneId: "schema-2.scene.json",
    };
    const replaced = replaceSketchImages(placed, "dessin-1.png", final, {
      replaces: ATTRS.diagramSceneId,
    });
    expect(replaced.changed).toBe(true);
    expect(replaced.doc.content?.[1]?.attrs).toEqual(final);
    // Schéma modifié entre-temps (autre fichier) : laissé tel quel.
    const kept = replaceSketchImages(placed, "dessin-1.png", final, {
      replaces: "autre.scene.json",
    });
    expect(kept.changed).toBe(false);
  });
});

describe("withSketchScenes", () => {
  it("gives each sketch image of the summary its scene", () => {
    const doc = withSketchScenes(SUMMARY, [
      {
        sceneId: "dessin-1.scene.json",
        attachmentId: "dessin-1.png",
        scene: { version: 1, width: 10, height: 10, elements: [] },
        lines: [],
        strokes: 0,
      },
    ]);
    expect(doc.content?.[1]?.attrs?.drawingSceneId).toBe("dessin-1.scene.json");
    expect(doc.content?.[2]?.attrs?.drawingSceneId).toBeUndefined();
  });
});

// QA 0.10.0-17 (D-B1) : l'image du croquis posée dans la synthèse a son
// texte de remplacement ; un Ctrl+Z qui la ramène ne laisse plus alt vide.
describe("withSketchScenes, texte de remplacement", () => {
  const sketch = {
    sceneId: "dessin-1.scene.json",
    attachmentId: "dessin-1.png",
    scene: {
      version: 1 as const,
      width: 10,
      height: 10,
      elements: [
        {
          id: "t",
          type: "text" as const,
          ink: "green" as const,
          x: 1,
          y: 1,
          text: "Postes",
        },
      ],
    },
    lines: [],
    strokes: 0,
  };

  it("pose celui du croquis quand l'image n'en a pas", () => {
    const doc = withSketchScenes(SUMMARY, [sketch]);
    expect(doc.content?.[1]?.attrs?.alt).toBe("Drawing: Postes");
    expect(doc.content?.[2]?.attrs?.alt).toBeUndefined();
  });

  it("garde un texte déjà là", () => {
    const doc = withSketchScenes(
      {
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { attachmentId: "dessin-1.png", alt: "Mon croquis" },
          },
        ],
      },
      [sketch],
    );
    expect(doc.content?.[0]?.attrs?.alt).toBe("Mon croquis");
  });
});

describe("placeDiagram", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "text*" },
      text: {},
      image: {
        group: "block",
        attrs: {
          attachmentId: { default: null },
          src: { default: null },
          diagramSceneId: { default: null },
          sketchAttachmentId: { default: null },
          drawingSceneId: { default: null },
        },
      },
    },
  });

  it("goes through the open summary editor, as one undoable transaction", async () => {
    const state = EditorState.create({ doc: schema.nodeFromJSON(SUMMARY) });
    const dispatch = vi.fn();
    const view = {
      state,
      dispatch,
      isDestroyed: false,
    } as unknown as EditorView;
    registerSummaryView("note-1", view);

    const placed = await placeDiagram({
      sessionId: "s",
      enhancedNoteId: "note-1",
      sketchAttachmentId: "dessin-1.png",
      attrs: ATTRS,
    });
    unregisterSummaryView("note-1", view);

    expect(placed).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const next = state.apply(dispatch.mock.calls[0][0]);
    expect(next.doc.child(1).attrs).toEqual(ATTRS);
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });

  // QA 0.10.0-16 (L91) : pas ciblés, avec l'historique réel. Le schéma
  // final remplace le provisoire hors historique ; un seul Ctrl Z ramène
  // toujours le croquis.
  it("one undo brings the sketch back after the provisional and final diagrams", async () => {
    const view = {
      state: EditorState.create({
        doc: schema.nodeFromJSON(SUMMARY),
        plugins: [history()],
      }),
      isDestroyed: false,
      dispatch(tr: Transaction) {
        view.state = view.state.apply(closeHistory(tr));
      },
    };
    registerSummaryView("note-1", view as unknown as EditorView);
    await placeDiagram({
      sessionId: "s",
      enhancedNoteId: "note-1",
      sketchAttachmentId: "dessin-1.png",
      attrs: ATTRS,
    });
    const FINAL = {
      ...ATTRS,
      attachmentId: "schema-2.png",
      diagramSceneId: "schema-2.scene.json",
    };
    await placeDiagram({
      sessionId: "s",
      enhancedNoteId: "note-1",
      sketchAttachmentId: "dessin-1.png",
      attrs: FINAL,
      replaces: ATTRS.diagramSceneId,
    });
    unregisterSummaryView("note-1", view as unknown as EditorView);
    expect(view.state.doc.child(1).attrs).toEqual(FINAL);

    undo(view.state, (tr) => view.dispatch(tr));
    expect(view.state.doc.child(1).attrs).toMatchObject({
      attachmentId: "dessin-1.png",
      diagramSceneId: null,
    });
  });

  it("writes the stored summary on the body it read when no editor is open", async () => {
    const content = JSON.stringify(SUMMARY);
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      enhancedNotes: [{ id: "note-1", content, contentFormat: "json" }],
    });

    const placed = await placeDiagram({
      sessionId: "s",
      enhancedNoteId: "note-1",
      sketchAttachmentId: "dessin-1.png",
      attrs: ATTRS,
    });

    expect(placed).toBe(true);
    const call = mocks.applySessionContentCorrections.mock.calls[0][0];
    expect(call.summaries[0].currentContent).toBe(content);
    expect(JSON.parse(call.summaries[0].nextContent).content[1].attrs).toEqual(
      ATTRS,
    );
  });

  it("does nothing when the sketch is no longer in the summary", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      enhancedNotes: [
        {
          id: "note-1",
          content: JSON.stringify({ type: "doc", content: [] }),
          contentFormat: "json",
        },
      ],
    });

    const placed = await placeDiagram({
      sessionId: "s",
      enhancedNoteId: "note-1",
      sketchAttachmentId: "dessin-1.png",
      attrs: ATTRS,
    });

    expect(placed).toBe(false);
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });
});
