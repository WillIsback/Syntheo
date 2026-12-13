import { history, undo } from "prosemirror-history";
import { Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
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
  registerSummaryView,
  unregisterSummaryView,
} from "../summary/place-diagram";
import { appendToSummary } from "./append";

// Lot 11 (spec § 11.3) : l'illustration va à la fin de la synthèse ; dans
// l'éditeur ouvert, une transaction que Ctrl Z annule.
const SUMMARY = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Décisions" }] },
  ],
};
const IMAGE = {
  type: "image",
  attrs: {
    attachmentId: "schema-1.png",
    diagramSceneId: "schema-1.scene.json",
  },
};

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    text: {},
    image: {
      group: "block",
      attrs: {
        attachmentId: { default: null },
        diagramSceneId: { default: null },
      },
    },
  },
});

beforeEach(() => vi.clearAllMocks());

describe("ajout à la fin de la synthèse", () => {
  it("passe par l'éditeur ouvert, en une transaction annulable", async () => {
    let state = EditorState.create({
      doc: schema.nodeFromJSON(SUMMARY),
      plugins: [history()],
    });
    const view = {
      get state() {
        return state;
      },
      dispatch: (tr: Parameters<EditorView["dispatch"]>[0]) => {
        state = state.apply(tr);
      },
      isDestroyed: false,
    } as unknown as EditorView;
    registerSummaryView("note-1", view);
    const done = await appendToSummary({
      sessionId: "s",
      enhancedNoteId: "note-1",
      blocks: [IMAGE],
    });
    unregisterSummaryView("note-1", view);

    expect(done).toBe(true);
    expect(state.doc.childCount).toBe(2);
    expect(state.doc.lastChild?.attrs.attachmentId).toBe("schema-1.png");
    undo(state, (tr) => {
      state = state.apply(tr);
    });
    expect(state.doc.childCount).toBe(1);
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });

  it("sans éditeur ouvert, écrit la synthèse sur le corps lu", async () => {
    const content = JSON.stringify(SUMMARY);
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      enhancedNotes: [{ id: "note-1", content, contentFormat: "json" }],
    });
    expect(
      await appendToSummary({
        sessionId: "s",
        enhancedNoteId: "note-1",
        blocks: [IMAGE],
      }),
    ).toBe(true);
    const call = mocks.applySessionContentCorrections.mock.calls[0][0];
    expect(call.summaries[0].currentContent).toBe(content);
    expect(JSON.parse(call.summaries[0].nextContent).content).toEqual([
      SUMMARY.content[0],
      IMAGE,
    ]);
  });

  it("ne fait rien sans synthèse lisible", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({ enhancedNotes: [] });
    expect(
      await appendToSummary({
        sessionId: "s",
        enhancedNoteId: "note-1",
        blocks: [IMAGE],
      }),
    ).toBe(false);
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });
});
