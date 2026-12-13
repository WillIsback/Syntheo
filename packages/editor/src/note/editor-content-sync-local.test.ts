import { history } from "prosemirror-history";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startExternalContentSync } from "./editor-content-sync";
import type { JSONContent } from "./editor-types";
import { schema } from "./schema";

// Issue 993 : un retour d'enregistrement arrivé pendant la frappe attend la
// perte du focus. « /dessin » puis Entrée retire le texte et ouvre le cadre
// de dessin, qui prend le focus : le retour en attente (qui contient
// encore « /dessin ») remplaçait alors tout le document. Le texte
// revenait, le menu « / » aussi, le cadre partait en tête de note, et
// l'enregistrement de la suppression était annulé. Un document modifié
// après l'arrivée du contenu en attente est plus récent que lui : il n'est
// pas remplacé.

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

const paragraphs = (...texts: string[]): JSONContent => ({
  type: "doc",
  content: texts.map((text) =>
    text
      ? { type: "paragraph", content: [{ type: "text", text }] }
      : { type: "paragraph" },
  ),
});

function setup(initial: JSONContent) {
  const doc = schema.nodeFromJSON(initial);
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({ doc, plugins: [history()] }),
  });
  views.push(view);
  let focused = true;
  vi.spyOn(view, "hasFocus").mockImplementation(() => focused);
  const cancel = vi.fn();
  const sync = (content: JSONContent) =>
    startExternalContentSync({
      viewRef: { current: view },
      previousContentRef: { current: initial },
      compositionStateRef: { current: { active: false, endedAt: 0 } },
      reconciledInitialContent: content,
      syncContentWhenFocused: false,
      enforceTitleHeading: false,
      readOnly: false,
      onUpdate: { cancel },
    });
  const blur = () => {
    focused = false;
    view.dom.dispatchEvent(new Event("blur"));
  };
  return { view, sync, blur, cancel };
}

function typeAtEnd(view: EditorView, text: string) {
  const end = view.state.doc.content.size - 1;
  const tr = view.state.tr.insertText(text, end, end);
  view.dispatch(
    tr.setSelection(TextSelection.create(tr.doc, end + text.length)),
  );
}

describe("retour d'enregistrement en attente du focus", () => {
  it("ne remplace pas un document modifié depuis son arrivée", () => {
    const { view, sync, blur, cancel } = setup(paragraphs("Note", ""));
    typeAtEnd(view, "/dessin");
    // Retour de l'enregistrement de « /dessin », pendant la frappe.
    sync(paragraphs("Note", "/dessin"));
    // Entrée : la commande retire « /dessin », puis le cadre prend le focus.
    const end = view.state.doc.content.size - 1;
    view.dispatch(view.state.tr.delete(end - "/dessin".length, end));
    blur();

    expect(view.state.doc.textContent).toBe("Note");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("applique encore un contenu extérieur quand rien n'a changé ici", () => {
    const { view, sync, blur } = setup(paragraphs("Note", ""));
    sync(paragraphs("Note", "Ajout venu d'ailleurs"));
    blur();

    expect(view.state.doc.textContent).toBe("NoteAjout venu d'ailleurs");
  });
});
