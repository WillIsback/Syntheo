import type { Node as ProseMirrorNode } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { schema } from "../note/schema";
import type { FileHandlerConfig } from "./file-handler";
import { pastedBlobImagesPlugin } from "./pasted-blob-images";

// Issue 804 : sous WebKitGTK, une capture collée n'arrive pas dans
// l'événement paste (aucun fichier) ; la WebView insère elle-même une
// <img src="blob:…">, que ProseMirror lit en nœud image sans pièce jointe.
// Le plugin lit ce blob, l'enregistre comme pièce jointe et remplace le
// nœud par l'image enregistrée.

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const BLOB_SRC = "blob:tauri://localhost/2f0c6d1e-capture";
const views: EditorView[] = [];

afterEach(() => {
  for (const view of views) view.destroy();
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

function upload() {
  return vi.fn(async (file: File) => ({
    url: `asset://localhost/attachments/${file.name}`,
    attachmentId: file.name,
    path: `/vault/sessions/s1/attachments/${file.name}`,
  }));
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
      plugins: [pastedBlobImagesPlugin(config)],
    }),
  });
  views.push(view);
  return view;
}

function blobImage(src = BLOB_SRC) {
  return schema.nodes.image.create({ src, attachmentId: null });
}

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

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("pastedBlobImagesPlugin", () => {
  it("saves a pasted blob image as an attachment and points the node at it", async () => {
    stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage());
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    const file = onFileUpload.mock.calls[0]![0];
    expect(file.name).toBe("image.png");
    expect(file.type).toBe("image/png");
    expect(images(view)).toEqual([
      expect.objectContaining({
        src: "asset://localhost/attachments/image.png",
        attachmentId: "image.png",
      }),
    ]);
  });

  it("finds the node again after it moved during the save", async () => {
    stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage());
    view.dispatch(
      view.state.tr.insert(
        0,
        schema.node("paragraph", null, [schema.text("Avant")]),
      ),
    );
    await settle();

    expect(images(view)).toEqual([
      expect.objectContaining({ attachmentId: "image.png" }),
    ]);
  });

  it("saves the same blob only once across transactions", async () => {
    stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage());
    insertAtEnd(view, blobImage());
    view.dispatch(view.state.tr.insertText("x", 1));
    await settle();

    expect(onFileUpload).toHaveBeenCalledTimes(1);
    expect(images(view).map((attrs) => attrs.attachmentId)).toEqual([
      "image.png",
      "image.png",
    ]);
  });

  it.each([
    ["https://exemple.fr/photo.png"],
    ["file:///tmp/photo.png"],
    ["data:image/png;base64,iVBORw0KGgo="],
  ])("never reads the image source %s", async (src) => {
    const fetch = stubFetch();
    const onFileUpload = upload();
    const view = createEditor({ onFileUpload });

    insertAtEnd(view, blobImage(src));
    await settle();

    expect(fetch).not.toHaveBeenCalled();
    expect(onFileUpload).not.toHaveBeenCalled();
  });

  it("keeps an unsupported image type as is and reports it once", async () => {
    stubFetch("image/tiff");
    const onFileUpload = upload();
    const onFileUploadError = vi.fn();
    const view = createEditor({ onFileUpload, onFileUploadError });

    insertAtEnd(view, blobImage());
    await settle();
    view.dispatch(view.state.tr.insertText("x", 1));
    await settle();

    expect(onFileUpload).not.toHaveBeenCalled();
    expect(onFileUploadError).toHaveBeenCalledTimes(1);
    expect(images(view)).toEqual([
      expect.objectContaining({ src: BLOB_SRC, attachmentId: null }),
    ]);
  });

  it("keeps the image and reports once when the blob cannot be read", async () => {
    const fetch = stubFetch("image/png", true);
    const onFileUploadError = vi.fn();
    const view = createEditor({ onFileUpload: upload(), onFileUploadError });

    insertAtEnd(view, blobImage());
    await settle();
    insertAtEnd(view, blobImage());
    await settle();

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onFileUploadError).toHaveBeenCalledTimes(1);
    expect(images(view)[0]).toEqual(
      expect.objectContaining({ src: BLOB_SRC, attachmentId: null }),
    );
  });

  it("keeps the image and reports when the save fails", async () => {
    stubFetch();
    const saveError = new Error("disk full");
    const onFileUploadError = vi.fn();
    const view = createEditor({
      onFileUpload: vi.fn().mockRejectedValue(saveError),
      onFileUploadError,
    });

    insertAtEnd(view, blobImage());
    await settle();

    expect(onFileUploadError).toHaveBeenCalledWith(saveError, expect.any(File));
    expect(images(view)[0]).toEqual(
      expect.objectContaining({ src: BLOB_SRC, attachmentId: null }),
    );
  });

  // Une note déjà enregistrée avec une adresse blob: morte (avant ce
  // correctif) ne déclenche ni lecture ni message à chaque ouverture.
  it("does not read blob images already in the document when it opens", async () => {
    const fetch = stubFetch();
    const view = createEditor(
      { onFileUpload: upload() },
      schema.node("doc", null, [blobImage()]),
    );
    view.dispatch(view.state.tr.insertText("x", 0));
    await settle();

    expect(fetch).not.toHaveBeenCalled();
  });

  it("does nothing in an editor without attachment saving", async () => {
    const fetch = stubFetch();
    const view = createEditor({});

    insertAtEnd(view, blobImage());
    await settle();

    expect(fetch).not.toHaveBeenCalled();
    expect(images(view)[0]).toEqual(expect.objectContaining({ src: BLOB_SRC }));
  });
});
