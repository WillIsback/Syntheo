import { history, undo } from "prosemirror-history";
import { Schema } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fileHandlerPlugin } from "./file-handler";

// Issue 988 : juste après le collage d'une image, la sélection restait sur
// l'image (NodeSelection, sans repère visible) et les premières lettres
// tapées la remplaçaient. Après un collage ou un dépôt, le curseur est placé
// juste après l'image ; un paragraphe vide est créé si elle est le dernier
// bloc. Annuler défait toujours l'insertion en un pas.

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*", toDOM: () => ["p", 0] },
    image: {
      group: "block",
      atom: true,
      attrs: { src: { default: null }, attachmentId: { default: null } },
      toDOM: () => ["img"],
    },
    text: {},
  },
});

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
  const plugin = fileHandlerPlugin({
    onFileUpload: () =>
      Promise.resolve({
        url: "asset://image.png",
        attachmentId: "a1",
        path: "",
      }),
  });
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({
      doc,
      selection: TextSelection.create(doc, cursor),
      plugins: [history(), plugin],
    }),
  });
  views.push(view);
  return { view, plugin };
}

const image = () =>
  new File([new Uint8Array([1])], "capture.png", { type: "image/png" });

async function paste(
  view: EditorView,
  plugin: ReturnType<typeof fileHandlerPlugin>,
) {
  const handled = plugin.props.handlePaste!.call(
    plugin,
    view,
    { clipboardData: { files: [image()], items: [] } } as never,
    {} as never,
  );
  expect(handled).toBe(true);
  await vi.waitFor(() => {
    let found = false;
    view.state.doc.descendants((node) => {
      if (node.type.name === "image") found = true;
    });
    expect(found).toBe(true);
  });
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

describe("curseur après le collage d'une image", () => {
  it("la frappe suit l'image au lieu de la remplacer", async () => {
    const { view, plugin } = makeView(["avant", "après"], 6);
    await paste(view, plugin);

    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, "abc");

    expect(blocks(view)).toEqual(["avant", "[image]", "abcaprès"]);
  });

  it("crée un paragraphe vide quand l'image est le dernier bloc", async () => {
    const { view, plugin } = makeView(["avant"], 6);
    await paste(view, plugin);

    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, "suite");

    expect(blocks(view)).toEqual(["avant", "[image]", "suite"]);
  });

  it("défait le collage en un seul pas", async () => {
    const { view, plugin } = makeView(["avant"], 6);
    await paste(view, plugin);

    undo(view.state, view.dispatch);

    expect(blocks(view)).toEqual(["avant"]);
  });
});

describe("curseur après le dépôt d'une image", () => {
  it("place le curseur après l'image déposée", async () => {
    const { view, plugin } = makeView(["avant", "après"], 1);
    const handled = plugin.props.handleDrop!.call(
      plugin,
      Object.assign(view, { posAtCoords: () => ({ pos: 7 }) }),
      {
        dataTransfer: { files: [image()], items: [] },
        clientX: 0,
        clientY: 0,
        preventDefault: () => {},
      } as never,
      {} as never,
      false,
    );
    expect(handled).toBe(true);
    await vi.waitFor(() => expect(blocks(view)).toContain("[image]"));

    expect(view.state.selection).toBeInstanceOf(TextSelection);
    type(view, "x");

    expect(blocks(view)).toEqual(["avant", "[image]", "xaprès"]);
  });
});
