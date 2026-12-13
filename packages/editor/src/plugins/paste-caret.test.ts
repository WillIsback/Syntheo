import { history, undo } from "prosemirror-history";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";

import { schema } from "../note/schema";
import { imageTrailingParagraphPlugin } from "./image-trailing-paragraph";
import { pasteCaretPlugin } from "./paste-caret";

// Issue 988 (suite) : sous WebKitGTK, une capture collée n'arrive pas en
// fichier. La WebView colle du HTML avec une <img src="blob:…">, que
// ProseMirror insère par son collage par défaut ; la sélection restait sur
// l'image (NodeSelection, sans repère visible) et la frappe la remplaçait.
// Après un collage, le curseur passe juste après l'image, et un seul
// Ctrl+Z défait le collage.

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function makeView(paragraphs: string[], cursor: number) {
  const doc = schema.node(
    "doc",
    null,
    paragraphs.map((text) =>
      schema.node("paragraph", null, text ? [schema.text(text)] : []),
    ),
  );
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({
      doc,
      selection: TextSelection.create(doc, cursor),
      plugins: [history(), imageTrailingParagraphPlugin(), pasteCaretPlugin()],
    }),
  });
  views.push(view);
  return view;
}

function blocks(view: EditorView) {
  const out: string[] = [];
  view.state.doc.forEach((node) =>
    out.push(node.type.name === "image" ? "[image]" : node.textContent),
  );
  return out;
}

function type(view: EditorView, text: string) {
  const { from, to } = view.state.selection;
  view.dispatch(view.state.tr.insertText(text, from, to));
}

const BLOB_IMAGE = '<img src="blob:http://localhost/capture">';

// jsdom n'a pas ClipboardEvent : un événement « paste » nu suffit à
// ProseMirror, qui marque la transaction uiEvent=paste.
function pasteHTML(view: EditorView, html: string) {
  view.pasteHTML(html, new Event("paste") as ClipboardEvent);
}

describe("curseur après le collage HTML d'une capture en blob:", () => {
  it("image en dernier bloc : la frappe suit l'image", () => {
    const view = makeView(["avant", ""], 8);
    pasteHTML(view, BLOB_IMAGE);

    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, "suite");

    expect(blocks(view)).toEqual(["avant", "[image]", "suite"]);
  });

  it("image collée au milieu d'un paragraphe : la frappe suit l'image", () => {
    const view = makeView(["avantaprès"], 6);
    pasteHTML(view, BLOB_IMAGE);

    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, "x");

    expect(blocks(view)).toEqual(["avant", "[image]", "xaprès"]);
  });

  it("un seul Ctrl+Z défait le collage", () => {
    const view = makeView(["avant", ""], 8);
    pasteHTML(view, BLOB_IMAGE);

    undo(view.state, view.dispatch);

    expect(blocks(view)).toEqual(["avant", ""]);
  });

  it("ne déplace pas une sélection de nœud faite hors collage", () => {
    const view = makeView(["avant", ""], 8);
    pasteHTML(view, BLOB_IMAGE);
    let imagePos = -1;
    view.state.doc.forEach((node, offset) => {
      if (node.type.name === "image") imagePos = offset;
    });
    view.dispatch(
      view.state.tr.setSelection(
        NodeSelection.create(view.state.doc, imagePos),
      ),
    );

    expect(view.state.selection).toBeInstanceOf(NodeSelection);
  });
});

describe("éditeur de note", () => {
  it("installe le greffon du curseur après collage", async () => {
    const { buildNoteEditorPlugins } = await import("../note/editor-plugins");
    const plugins = buildNoteEditorPlugins({
      setCompositionActive: () => {},
      readOnly: false,
      notifyDocumentChange: () => null,
      onUpdateRef: { current: () => {} },
      enforceTitleHeading: false,
      collaboration: undefined,
      onNavigateToTitle: undefined,
      commentAnchorsEnabled: false,
      commentAnchorsEventRef: { current: undefined },
      placeholderComponent: undefined,
      persistentPlaceholderComponent: undefined,
      onLinkOpen: undefined,
      mentionConfig: undefined,
      sessionMentionDropConfig: undefined,
      fileHandlerConfig: undefined,
      extraPlugins: undefined,
    } as never);

    expect(
      plugins.some((plugin) =>
        (plugin as unknown as { key: string }).key.startsWith("pasteCaret$"),
      ),
    ).toBe(true);
  });
});
