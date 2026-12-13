import { Schema } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { describe, expect, it, vi } from "vitest";

import { fileHandlerPlugin } from "./file-handler";

// Déplacer un dessin ou un schéma dans la note le clonait (retour de
// William, 2026-12-13) : WebKitGTK joint l'image en fichier au glisser
// interne, et ce greffon l'insérait comme un fichier déposé. Un glisser
// interne de ProseMirror (`view.dragging`) est laissé à ProseMirror, qui
// déplace le nœud.
describe("dépôt de fichiers", () => {
  it("laisse un glisser interne à ProseMirror", () => {
    const onDrop = vi.fn(() => true);
    const plugin = fileHandlerPlugin({ onDrop } as never);
    const file = new File([new Uint8Array([1])], "dessin.png", {
      type: "image/png",
    });
    const view = {
      dragging: { slice: {}, move: true },
      posAtCoords: () => ({ pos: 3 }),
    };
    const event = {
      dataTransfer: { files: [file], items: [] },
      clientX: 0,
      clientY: 0,
      preventDefault: vi.fn(),
    };
    const handled = plugin.props.handleDrop!.call(
      plugin,
      view as never,
      event as never,
      {} as never,
      true,
    );
    expect(handled).toBe(false);
    expect(onDrop).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("prend toujours un fichier venu de l'extérieur", () => {
    const onDrop = vi.fn(() => true);
    const plugin = fileHandlerPlugin({ onDrop } as never);
    const file = new File([new Uint8Array([1])], "photo.png", {
      type: "image/png",
    });
    const handled = plugin.props.handleDrop!.call(
      plugin,
      { dragging: null, posAtCoords: () => ({ pos: 3 }) } as never,
      {
        dataTransfer: { files: [file], items: [] },
        clientX: 0,
        clientY: 0,
        preventDefault: vi.fn(),
      } as never,
      {} as never,
      false,
    );
    expect(handled).toBe(true);
    expect(onDrop).toHaveBeenCalled();
  });
});

// QA de l'alpha 0.10.0-3 : glisser un dessin plus bas dans Mes notes le
// dupliquait. Le nœud était déjà sélectionné : ProseMirror ne note pas le
// nœud glissé et, au dépôt, retire « la sélection », qui entre-temps était
// devenue un curseur vide (changement de sélection du DOM pendant le
// glisser). Le nœud glissé est noté dès le début du glisser.
describe("glisser d'un nœud déjà sélectionné", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "text*", toDOM: () => ["p", 0] },
      image: {
        group: "block",
        atom: true,
        draggable: true,
        toDOM: () => ["img"],
      },
      text: {},
    },
  });

  it("note le nœud glissé, que la sélection change ou non ensuite", async () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("avant")]),
      schema.node("image"),
      schema.node("paragraph", null, [schema.text("après")]),
    ]);
    const imagePos = 7;
    const view = new EditorView(document.createElement("div"), {
      state: EditorState.create({
        doc,
        selection: NodeSelection.create(doc, imagePos),
        plugins: [fileHandlerPlugin({})],
      }),
    });
    const elementFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => null;
    try {
      const event = new Event("dragstart", { bubbles: true });
      Object.defineProperty(event, "dataTransfer", {
        value: {
          files: [],
          clearData: () => {},
          setData: () => {},
          effectAllowed: "",
        },
      });
      view.dom.dispatchEvent(event);
      await Promise.resolve();
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)),
      );
      const dragged = view.dragging?.node;
      expect(dragged).toBeInstanceOf(NodeSelection);
      expect(dragged?.from).toBe(imagePos);
      expect(dragged?.node.type.name).toBe("image");
    } finally {
      document.elementFromPoint = elementFromPoint;
      view.destroy();
    }
  });
});
