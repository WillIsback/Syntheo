import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { schema } from "@syntheo/editor/note";

import { drawingFrameKey, drawingFrameStatePlugin } from "./frame-state";
import {
  onDrawingInNotesRequest,
  openPendingDrawing,
  requestDrawingInNotes,
} from "./notes-drawing-request";

// Retour de l'alpha 0.10.0-1 : depuis une synthèse déjà générée, on ne
// pouvait pas dessiner pour régénérer avec le dessin. « / Dessin » et
// Ctrl Maj D, depuis la synthèse, passent sur « Mes notes » et y ouvrent le
// cadre au bout des notes, même si l'éditeur des notes n'était pas monté.

const views: EditorView[] = [];
const unsubscribes: (() => void)[] = [];

afterEach(() => {
  for (const view of views) view.destroy();
  views.length = 0;
  for (const off of unsubscribes) off();
  unsubscribes.length = 0;
});

function notesView(...texts: string[]) {
  const doc = schema.node(
    "doc",
    null,
    texts.map((t) => schema.node("paragraph", null, t ? [schema.text(t)] : [])),
  );
  let state = EditorState.create({ doc, plugins: [drawingFrameStatePlugin()] });
  // Curseur au début : le cadre doit quand même aller au bout.
  state = state.apply(state.tr.setSelection(TextSelection.create(doc, 1)));
  const view = new EditorView(document.createElement("div"), { state });
  views.push(view);
  return view;
}

describe("dessin demandé depuis la synthèse", () => {
  it("ouvre le cadre au bout des notes montées après la demande", () => {
    const showNotes = vi.fn();
    unsubscribes.push(onDrawingInNotesRequest("s1", showNotes));

    expect(requestDrawingInNotes("s1")).toBe(true);
    expect(showNotes).toHaveBeenCalledTimes(1);

    // « Mes notes » se monte ensuite.
    const view = notesView("Budget", "Risques");
    expect(openPendingDrawing("s1", view)).toBe(true);
    expect(drawingFrameKey.getState(view.state)).toMatchObject({
      pos: view.state.doc.content.size,
      replace: null,
    });

    // Une seule fois : un autre montage n'ouvre rien.
    expect(openPendingDrawing("s1", notesView("Autre"))).toBe(false);
  });

  it("ouvre le cadre à la place d'une dernière ligne vide", () => {
    unsubscribes.push(onDrawingInNotesRequest("s2", () => {}));
    requestDrawingInNotes("s2");
    const view = notesView("Budget", "");

    expect(openPendingDrawing("s2", view)).toBe(true);
    expect(drawingFrameKey.getState(view.state)?.pos).toBe(8);
  });

  it("ne garde aucune demande sans synthèse pour la recevoir", () => {
    expect(requestDrawingInNotes("s3")).toBe(false);
    expect(openPendingDrawing("s3", notesView("Budget"))).toBe(false);
  });

  it("ne vise que la session demandée", () => {
    const other = vi.fn();
    unsubscribes.push(onDrawingInNotesRequest("s5", other));
    unsubscribes.push(onDrawingInNotesRequest("s4", () => {}));

    requestDrawingInNotes("s4");
    expect(other).not.toHaveBeenCalled();
    expect(openPendingDrawing("s5", notesView("Budget"))).toBe(false);
  });
});
