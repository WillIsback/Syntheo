import { history, redo, undo } from "prosemirror-history";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { schema } from "../note/schema";
import {
  type FileHandlerConfig,
  FileUploadError,
  type FileUploadResult,
} from "./file-handler";
import { pastedBlobImagesPlugin } from "./pasted-blob-images";

// Issue 867 : sous WebKitGTK, une capture collée n'arrive pas dans
// l'événement paste (aucun fichier) ; la WebView insère elle-même une
// <img src="blob:…">, que ProseMirror lit en nœud image sans pièce jointe.
// Le plugin lit ce blob, l'enregistre comme pièce jointe et pointe le nœud
// sur l'image enregistrée ; une image qui ne peut pas l'être est retirée.
// Le registre des blobs est partagé par le module : chaque test prend sa
// propre adresse.

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
let counter = 0;
const newBlobSrc = () => `blob:tauri://localhost/capture-${++counter}`;
const views: EditorView[] = [];

afterEach(() => {
  for (const view of views) if (!view.isDestroyed) view.destroy();
  views.length = 0;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetch(type = "image/png", fail = false) {
  const fetch = vi.fn(async () => {
    if (fail) throw new TypeError("Failed to fetch");
    return { ok: true, blob: async () => new Blob([PNG_BYTES], { type }) };
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const saved = (file: File): FileUploadResult => ({
  url: `asset://localhost/attachments/${file.name}`,
  attachmentId: file.name,
  path: `/vault/sessions/s1/attachments/${file.name}`,
});

function upload() {
  return vi.fn(async (file: File) => saved(file));
}

/** Enregistrement qui ne répond qu'à l'appel de `finish`. */
function slowUpload() {
  let finish = () => {};
  const onFileUpload = vi.fn(
    (file: File) =>
      new Promise<FileUploadResult>((resolve) => {
        finish = () => resolve(saved(file));
      }),
  );
  return { onFileUpload, finish: () => finish() };
}

function createEditor(config: FileHandlerConfig, initial?: ProseMirrorNode) {
  const doc =
    initial ??
    schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Notes")]),
    ]);
  const host = document.createElement("div");
  document.body.append(host);
  const view = new EditorView(host, {
    state: EditorState.create({
      doc,
      plugins: [history(), pastedBlobImagesPlugin(config)],
    }),
  });
  views.push(view);
  return view;
}

function blobImage(src: string) {
  return schema.nodes.image.create({ src, attachmentId: null });
}

const docWith = (src: string) => schema.node("doc", null, [blobImage(src)]);

/** Insertion comme la lecture du DOM après le collage natif. */
function insertAtEnd(view: EditorView, node: ProseMirrorNode) {
  view.dispatch(view.state.tr.insert(view.state.doc.content.size, node));
}

function images(view: EditorView) {
  const found: Record<string, unknown>[] = [];
  view.state.doc.descendants((node) => {
    if (node.type.name === "image") found.push(node.attrs);
  });
  return found;
}

const savedImage = expect.objectContaining({
  src: "asset://localhost/attachments/image.png",
  attachmentId: "image.png",
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("pastedBlobImagesPlugin", () => {
  it("saves a pasted blob image as an attachment and points the node at it", async () => {
    stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage(newBlobSrc()));
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    const file = onFileUpload.mock.calls[0]![0];
    expect(file.name).toBe("image.png");
    expect(file.type).toBe("image/png");
    expect(images(view)).toEqual([savedImage]);
  });

  it("finds the node again after it moved during the save", async () => {
    stubFetch();
    const view = createEditor({ onFileUpload: upload() });

    insertAtEnd(view, blobImage(newBlobSrc()));
    view.dispatch(
      view.state.tr.insert(
        0,
        schema.node("paragraph", null, [schema.text("Avant")]),
      ),
    );
    await settle();

    expect(images(view)).toEqual([savedImage]);
  });

  it("saves the same blob only once across transactions", async () => {
    stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload });
    const src = newBlobSrc();

    insertAtEnd(view, blobImage(src));
    insertAtEnd(view, blobImage(src));
    view.dispatch(view.state.tr.insertText("x", 1));
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(images(view)).toEqual([savedImage, savedImage]);
  });

  it.each([
    ["https://exemple.fr/photo.png"],
    ["file:///tmp/photo.png"],
    ["data:image/png;base64,iVBORw0KGgo="],
  ])("never reads the image source %s", async (src) => {
    const fetch = stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload }, docWith(src));

    insertAtEnd(view, blobImage(src));
    await settle();

    expect(fetch).not.toHaveBeenCalled();
    expect(onFileUpload).not.toHaveBeenCalled();
  });

  it("does nothing in an editor without attachment saving", async () => {
    const fetch = stubFetch();
    const src = newBlobSrc();
    const view = createEditor({});

    insertAtEnd(view, blobImage(src));
    await settle();

    expect(fetch).not.toHaveBeenCalled();
    expect(images(view)).toEqual([expect.objectContaining({ src })]);
  });
});

describe("pasted blob image that cannot be saved", () => {
  // Laissé en blob:, il s'afficherait puis serait perdu au redémarrage.
  it("removes an image of an unsupported type and reports it once", async () => {
    stubFetch("image/tiff");
    const onFileUpload = upload();
    const onFileUploadError = vi.fn();
    const view = createEditor({ onFileUpload, onFileUploadError });
    const src = newBlobSrc();

    insertAtEnd(view, blobImage(src));
    await settle();
    insertAtEnd(view, blobImage(src));
    await settle();

    expect(onFileUpload).not.toHaveBeenCalled();
    expect(onFileUploadError).toHaveBeenCalledTimes(1);
    // Cause traduite par l'interface (issue 871).
    expect(onFileUploadError.mock.calls[0]![0]).toBeInstanceOf(FileUploadError);
    expect(onFileUploadError.mock.calls[0]![0]).toMatchObject({
      reason: "unsupported_type",
    });
    expect(images(view)).toEqual([]);
  });

  it("removes the image and reports once when the blob cannot be read", async () => {
    const fetch = stubFetch("image/png", true);
    const onFileUploadError = vi.fn();
    const view = createEditor({ onFileUpload: upload(), onFileUploadError });
    const src = newBlobSrc();

    insertAtEnd(view, blobImage(src));
    await settle();
    insertAtEnd(view, blobImage(src));
    await settle();

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onFileUploadError).toHaveBeenCalledTimes(1);
    expect(onFileUploadError.mock.calls[0]![0]).toMatchObject({
      reason: "unreadable",
    });
    expect(images(view)).toEqual([]);
  });

  // Capture plein écran de plus de 4 Mio : l'enregistrement la refuse.
  it("removes the image and reports the real error when the save fails", async () => {
    stubFetch();
    const tooLarge = new Error("Attachments must be smaller than 4 MB");
    const onFileUploadError = vi.fn();
    const view = createEditor({
      onFileUpload: vi.fn().mockRejectedValue(tooLarge),
      onFileUploadError,
    });

    insertAtEnd(view, blobImage(newBlobSrc()));
    await settle();

    expect(onFileUploadError).toHaveBeenCalledWith(tooLarge, expect.any(File));
    expect(images(view)).toEqual([]);
    undo(view.state, view.dispatch);
    expect(images(view)).toEqual([]);
  });
});

describe("pasted blob image across history and editors", () => {
  // Enregistrement de plus de 500 ms, puis « abc » tapé juste après
  // l'image : le premier Ctrl+Z n'annule que « abc ».
  it("keeps the saved image when a later edit is undone", async () => {
    stubFetch();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const { onFileUpload, finish } = slowUpload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage(newBlobSrc()));
    await settle();
    now.mockReturnValue(2_000);
    finish();
    await settle();
    now.mockReturnValue(2_100);
    insertAtEnd(view, schema.node("paragraph", null, [schema.text("abc")]));
    undo(view.state, view.dispatch);

    expect(images(view)).toEqual([savedImage]);
    expect(view.state.doc.textContent).not.toContain("abc");
  });

  it("points an image brought back by redo, without a second save", async () => {
    stubFetch();
    const { onFileUpload, finish } = slowUpload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage(newBlobSrc()));
    await settle();
    undo(view.state, view.dispatch);
    expect(images(view)).toEqual([]);
    finish();
    await settle();
    redo(view.state, view.dispatch);
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(images(view)).toEqual([savedImage]);
  });

  it("points the image when the editor reopens after closing mid-save", async () => {
    stubFetch();
    const { onFileUpload, finish } = slowUpload();
    const first = createEditor({ onFileUpload });
    const src = newBlobSrc();

    insertAtEnd(first, blobImage(src));
    await settle();
    first.destroy();
    finish();
    await settle();
    const reopened = createEditor({ onFileUpload }, docWith(src));
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(images(reopened)).toEqual([savedImage]);
  });

  it("silently saves a live blob found when an editor opens", async () => {
    stubFetch();
    const onFileUpload = upload();
    const onFileUploadError = vi.fn();
    const view = createEditor(
      { onFileUpload, onFileUploadError },
      docWith(newBlobSrc()),
    );
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(onFileUploadError).not.toHaveBeenCalled();
    expect(images(view)).toEqual([savedImage]);
  });

  // Note enregistrée avant ce correctif : adresse morte, rien à récupérer.
  it("leaves a dead blob found when an editor opens, without a message", async () => {
    const fetch = stubFetch("image/png", true);
    const onFileUploadError = vi.fn();
    const src = newBlobSrc();
    const view = createEditor(
      { onFileUpload: upload(), onFileUploadError },
      docWith(src),
    );
    await settle();
    view.dispatch(view.state.tr.insertText("x", 0));
    await settle();

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onFileUploadError).not.toHaveBeenCalled();
    expect(images(view)).toEqual([
      expect.objectContaining({ src, attachmentId: null }),
    ]);
  });

  // Issue 950 : WebKitGTK laisse la sélection de nœud sur l'image collée ;
  // la touche suivante, ou le collage suivant, la remplaçait.
  describe("sélection après le collage natif", () => {
    /** Collage natif : l'image remplace la sélection et reste sélectionnée. */
    function nativePaste(view: EditorView, src: string) {
      const tr = view.state.tr.replaceSelectionWith(blobImage(src));
      let pos = -1;
      tr.doc.descendants((node, at) => {
        if (node.type.name === "image" && node.attrs.src === src) pos = at;
      });
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
    }

    function placeCursorAtEnd(view: EditorView) {
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, view.state.doc.content.size - 1),
        ),
      );
    }

    it("garde l'image collée quand une touche suit", async () => {
      stubFetch();
      const view = createEditor({ onFileUpload: upload() });
      placeCursorAtEnd(view);

      nativePaste(view, newBlobSrc());
      expect(view.state.selection).toBeInstanceOf(TextSelection);
      await settle();
      const { from, to } = view.state.selection;
      view.dispatch(view.state.tr.insertText("Z", from, to));

      expect(images(view)).toEqual([savedImage]);
      expect(view.state.doc.textContent).toBe("NotesZ");
    });

    it("garde la première image quand une seconde est collée", async () => {
      stubFetch();
      const view = createEditor({ onFileUpload: upload() });
      placeCursorAtEnd(view);

      nativePaste(view, newBlobSrc());
      await settle();
      nativePaste(view, newBlobSrc());
      await settle();

      expect(images(view)).toEqual([savedImage, savedImage]);
    });

    it("laisse sélectionnée une image que l'on sélectionne soi-même", () => {
      stubFetch();
      const view = createEditor(
        { onFileUpload: upload() },
        docWith(newBlobSrc()),
      );
      view.dispatch(
        view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)),
      );
      expect(view.state.selection).toBeInstanceOf(NodeSelection);
    });
  });
});
