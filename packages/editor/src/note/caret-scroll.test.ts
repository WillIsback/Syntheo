import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it } from "vitest";

import { caretScrollPlugin } from "./caret-scroll";
import { schema } from "./schema";

// QA 0.10.0-26 (W1072, K1) : sous WebView2, après le collage d'une image
// dans le dernier bloc, le curseur et la frappe suivante restaient hors de
// la vue. Le défilement du collage partait avant que l'image ait sa
// hauteur, et la frappe (beforeinput de react-prosemirror) ne demandait
// aucun défilement.

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views) view.destroy();
  views.length = 0;
});

// Compteur interne d'EditorState : il croît à chaque scrollIntoView.
const scrolls = (state: EditorState) =>
  (state as unknown as { scrollToSelection: number }).scrollToSelection;

function mount(withPlugin = true) {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("Alpha un")]),
    schema.node("paragraph", null, [schema.text("Charlie trois")]),
  ]);
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
      plugins: withPlugin ? [caretScrollPlugin()] : [],
    }),
  });
  views.push(view);
  return view;
}

// Ce que fait react-prosemirror pour une frappe : l'événement beforeinput,
// puis une transaction d'insertion, sans scrollIntoView.
function type(view: EditorView, text: string) {
  view.dom.dispatchEvent(
    new InputEvent("beforeinput", {
      inputType: "insertText",
      data: text,
      bubbles: true,
      cancelable: true,
    }),
  );
  view.dispatch(view.state.tr.insertText(text));
}

// Collage en fin de note : l'image, puis un paragraphe pour le curseur.
function pasteImageAtEnd(view: EditorView) {
  const end = view.state.doc.content.size;
  const tr = view.state.tr.insert(end, [
    schema.nodes.image.create({ src: "asset://localhost/image.png" }),
    schema.nodes.paragraph.create(),
  ]);
  tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1));
  view.dispatch(tr.scrollIntoView());
}

const loadImage = (view: EditorView) =>
  view.dom.querySelector("img")!.dispatchEvent(new Event("load"));

describe("le curseur reste visible", () => {
  it("une frappe fait défiler jusqu'au curseur", () => {
    const view = mount();
    const before = scrolls(view.state);
    type(view, "Z");
    expect(view.state.doc.lastChild?.textContent).toBe("Charlie troisZ");
    expect(scrolls(view.state)).toBeGreaterThan(before);
  });

  it("témoin : sans le greffon, la frappe ne défile pas", () => {
    const view = mount(false);
    const before = scrolls(view.state);
    type(view, "Z");
    expect(scrolls(view.state)).toBe(before);
  });

  it("une transaction hors frappe ne défile pas", () => {
    const view = mount();
    const before = scrolls(view.state);
    view.dispatch(view.state.tr.insertText("Synchro", 1));
    expect(scrolls(view.state)).toBe(before);
  });

  it("l'image collée chargée, le curseur après elle est ramené dans la vue", () => {
    const view = mount();
    pasteImageAtEnd(view);
    const before = scrolls(view.state);
    const selection = view.state.selection;
    loadImage(view);
    expect(scrolls(view.state)).toBeGreaterThan(before);
    expect(view.state.selection.eq(selection)).toBe(true);
    expect(view.state.doc.childCount).toBe(4);
  });

  it("le curseur déplacé ailleurs entre-temps, le chargement ne défile pas", () => {
    const view = mount();
    pasteImageAtEnd(view);
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)),
    );
    const before = scrolls(view.state);
    loadImage(view);
    expect(scrolls(view.state)).toBe(before);
  });
});
