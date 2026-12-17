import { type Node as ProseMirrorNode, Schema } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { schema } from "../note/schema";
import { fileHandlerPlugin, type FileUploadResult } from "./file-handler";
import { imageTrailingParagraphPlugin } from "./image-trailing-paragraph";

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
  const dragSchema = new Schema({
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
    const doc = dragSchema.node("doc", null, [
      dragSchema.node("paragraph", null, [dragSchema.text("avant")]),
      dragSchema.node("image"),
      dragSchema.node("paragraph", null, [dragSchema.text("après")]),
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

// Issues 870 et 858 : après l'insertion d'une image collée ou déposée, la
// sélection couvrait l'image (sélection de nœud). La touche suivante la
// remplaçait, et l'image collée suivante remplaçait la précédente : sur trois
// images collées d'un coup, la première disparaissait.

const views: EditorView[] = [];

afterEach(() => {
  for (const view of views) if (!view.isDestroyed) view.destroy();
  views.length = 0;
  document.body.innerHTML = "";
});

const saved = (file: File): FileUploadResult => ({
  url: `asset://localhost/attachments/${file.name}`,
  attachmentId: file.name,
  path: `/vault/sessions/s1/attachments/${file.name}`,
});

const png = (name: string) =>
  new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
const pdf = (name: string) =>
  new File([new Uint8Array([37, 80])], name, { type: "application/pdf" });

function createView(doc: ProseMirrorNode, cursor: number) {
  const onFileUpload = vi.fn(async (file: File) => saved(file));
  const plugin = fileHandlerPlugin({ onFileUpload });
  let state = EditorState.create({
    doc,
    plugins: [plugin, imageTrailingParagraphPlugin()],
  });
  state = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, cursor)),
  );
  const view = new EditorView(
    document.body.appendChild(document.createElement("div")),
    { state },
  );
  views.push(view);
  return { view, plugin, onFileUpload };
}

function paste(
  view: EditorView,
  plugin: ReturnType<typeof fileHandlerPlugin>,
  files: File[],
) {
  const event = {
    clipboardData: { files, items: undefined },
  } as unknown as ClipboardEvent;
  return plugin.props.handlePaste!.call(
    plugin,
    view,
    event,
    view.state.doc.slice(0),
  );
}

function type(view: EditorView, text: string) {
  const { from, to } = view.state.selection;
  view.dispatch(view.state.tr.insertText(text, from, to));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const imageIds = (doc: ProseMirrorNode) => {
  const ids: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === "image") ids.push(node.attrs.attachmentId as string);
  });
  return ids;
};

describe("fileHandlerPlugin : sélection après l'insertion", () => {
  it("garde l'image collée et place le texte tapé après elle", async () => {
    const { view, plugin } = createView(
      schema.node("doc", null, [schema.node("paragraph")]),
      1,
    );

    expect(paste(view, plugin, [png("capture.png")])).toBe(true);
    await flush();

    expect(view.state.selection).toBeInstanceOf(TextSelection);
    expect(view.state.selection.empty).toBe(true);
    type(view, "Suite");
    expect(imageIds(view.state.doc)).toEqual(["capture.png"]);
    const after = view.state.doc.childAfter(
      view.state.doc.content.size - 1,
    ).node;
    expect(view.state.doc.textContent).toBe("Suite");
    expect(after?.textContent).toBe("Suite");
  });

  it("insère dans l'ordre les trois images collées d'un coup", async () => {
    const { view, plugin } = createView(
      schema.node("doc", null, [
        schema.node("paragraph", null, [schema.text("Avant")]),
      ]),
      6,
    );

    paste(view, plugin, [png("a.png"), png("b.png"), png("c.png")]);
    await flush();
    await flush();

    expect(imageIds(view.state.doc)).toEqual(["a.png", "b.png", "c.png"]);
    expect(view.state.doc.firstChild?.textContent).toBe("Avant");
  });

  it("place aussi le curseur après une pièce jointe collée", async () => {
    const { view, plugin } = createView(
      schema.node("doc", null, [schema.node("paragraph")]),
      1,
    );

    paste(view, plugin, [pdf("compte-rendu.pdf"), png("a.png")]);
    await flush();
    await flush();

    const names: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === "fileAttachment")
        names.push(node.attrs.name as string);
    });
    expect(names).toEqual(["compte-rendu.pdf"]);
    expect(imageIds(view.state.doc)).toEqual(["a.png"]);
    expect(view.state.selection).toBeInstanceOf(TextSelection);
  });

  it("place le curseur après une image déposée", async () => {
    const { view, plugin } = createView(
      schema.node("doc", null, [schema.node("paragraph")]),
      1,
    );
    view.posAtCoords = () => ({ pos: 1, inside: -1 });
    const event = {
      dataTransfer: { files: [png("depot.png")], items: undefined },
      preventDefault: () => {},
      clientX: 0,
      clientY: 0,
    } as unknown as DragEvent;

    expect(
      plugin.props.handleDrop!.call(
        plugin,
        view,
        event,
        view.state.doc.slice(0),
        false,
      ),
    ).toBe(true);
    await flush();

    type(view, "x");
    expect(imageIds(view.state.doc)).toEqual(["depot.png"]);
    expect(view.state.doc.textContent).toBe("x");
  });

  it("garde l'ordre de plusieurs fichiers déposés et place le curseur après le dernier", async () => {
    const { view, plugin } = createView(
      schema.node("doc", null, [schema.node("paragraph")]),
      1,
    );
    view.posAtCoords = () => ({ pos: 1, inside: -1 });
    const event = {
      dataTransfer: {
        files: [png("a.png"), png("b.png"), png("c.png")],
        items: undefined,
      },
      preventDefault: () => {},
      clientX: 0,
      clientY: 0,
    } as unknown as DragEvent;

    plugin.props.handleDrop!.call(
      plugin,
      view,
      event,
      view.state.doc.slice(0),
      false,
    );
    for (let i = 0; i < 4; i++) await flush();

    expect(imageIds(view.state.doc)).toEqual(["a.png", "b.png", "c.png"]);
    type(view, "x");
    const order: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === "image") order.push(node.attrs.attachmentId);
      if (node.isText) order.push(node.text!);
    });
    expect(order).toEqual(["a.png", "b.png", "c.png", "x"]);
  });
});
