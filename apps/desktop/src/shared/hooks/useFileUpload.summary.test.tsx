import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizePortableAttachmentUrls, schema } from "@syntheo/editor/note";
import { pastedBlobImagesPlugin } from "@syntheo/editor/plugins";

import { useFileUpload } from "./useFileUpload";

import { appendTrailingImages } from "~/session/summary-trailing-images";
import { collectImageReferences } from "~/store/zustand/ai-task/task-configs/enhance-image-references";
import { noteImageAttachmentIds } from "~/store/zustand/ai-task/task-configs/enhance-note-image-ids";

// Issue 804, capture collée depuis le presse-papiers : la WebView peut la
// nommer « image », sans extension. Le dossier des pièces jointes est simulé
// comme le fait `attachment_save` / `attachment_list` (crates/fs-sync-core) :
// l'identifiant est le nom du fichier, l'extension celle du nom, sans point.
// Enregistrement, liste des images de la synthèse et ajout en fin de
// synthèse sont les vrais.

const saved = vi.hoisted(() => new Map<string, string>());

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset:${path}`,
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    attachmentSave: vi.fn(
      async (sessionId: string, _data: number[], filename: string) => {
        const path = `/vault/sessions/${sessionId}/attachments/${filename}`;
        saved.set(filename, path);
        return { status: "ok", data: { path, attachmentId: filename } };
      },
    ),
    attachmentList: vi.fn(async () => ({
      status: "ok",
      data: [...saved].map(([attachmentId, path]) => {
        const dot = attachmentId.lastIndexOf(".");
        return {
          attachmentId,
          path,
          extension: dot > 0 ? attachmentId.slice(dot + 1) : "",
          modifiedAt: "",
        };
      }),
    })),
    attachmentRemove: vi.fn(),
  },
}));

vi.mock("~/session/attachments", () => ({
  catalogLocalNoteAttachment: vi.fn().mockResolvedValue(undefined),
  sha256Hex: vi.fn().mockResolvedValue("a".repeat(64)),
}));

function pastedScreenshot() {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer;
  return {
    name: "image",
    type: "image/png",
    size: bytes.byteLength,
    arrayBuffer: vi.fn().mockResolvedValue(bytes),
  } as unknown as File;
}

beforeEach(() => {
  saved.clear();
  vi.unstubAllGlobals();
});

function renderUpload() {
  const queryClient = new QueryClient();
  return renderHook(() => useFileUpload("session-1"), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

const summaryDoc = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Décisions de la réunion" }],
    },
  ],
};

describe("pasted screenshot in the note", () => {
  // Modèle qui ne lit pas les images (aucune image envoyée) : seule la liste
  // des pièces jointes désigne l'image de la note à garder.
  it("ends up in the summary images and at the end of the summary", async () => {
    const queryClient = new QueryClient();
    const { result } = renderHook(() => useFileUpload("session-1"), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    });
    let attachmentId = "";
    await act(async () => {
      ({ attachmentId } = await result.current(pastedScreenshot()));
    });

    const noteImageIds = await noteImageAttachmentIds(
      "session-1",
      [{ attachmentId }],
      [{ attachmentId }],
      [],
    );
    expect(noteImageIds).toEqual(["image.png"]);

    const summary = appendTrailingImages(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Décisions de la réunion" }],
          },
        ],
      },
      noteImageIds,
    );
    expect(summary.content?.[summary.content.length - 1]).toEqual({
      type: "image",
      attrs: { attachmentId: "image.png" },
    });
  });

  // Collage natif sous WebKitGTK : aucun fichier dans l'événement paste, la
  // WebView insère une <img src="blob:…"> que ProseMirror lit en nœud image
  // sans pièce jointe. Le plugin l'enregistre ; la note enregistrée garde la
  // pièce jointe, que la synthèse reprend.
  it("saves a natively pasted blob image so the summary keeps it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        blob: async () =>
          new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      })),
    );
    const { result } = renderUpload();
    const host = document.createElement("div");
    document.body.append(host);
    const view = new EditorView(host, {
      state: EditorState.create({
        doc: schema.node("doc", null, [schema.node("paragraph")]),
        plugins: [pastedBlobImagesPlugin({ onFileUpload: result.current })],
      }),
    });

    await act(async () => {
      view.dispatch(
        view.state.tr.insert(
          view.state.doc.content.size,
          schema.nodes.image.create({ src: "blob:tauri://localhost/c1" }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const stored = JSON.stringify(
      normalizePortableAttachmentUrls(view.state.doc.toJSON()),
    );
    view.destroy();

    // Issue 867 : plus d'adresse blob: (morte après une relance) dans la
    // note enregistrée ; l'image est désignée par sa pièce jointe.
    expect(stored).not.toContain("blob:");
    expect(JSON.parse(stored).content).toContainEqual(
      expect.objectContaining({
        type: "image",
        attrs: expect.objectContaining({ attachmentId: "image.png" }),
      }),
    );
    const noteReferences = collectImageReferences(stored);
    expect(noteReferences).toEqual([
      expect.objectContaining({ attachmentId: "image.png" }),
    ]);
    const noteImageIds = await noteImageAttachmentIds(
      "session-1",
      [],
      noteReferences,
      [],
    );
    expect(noteImageIds).toEqual(["image.png"]);
    const summary = appendTrailingImages(summaryDoc, noteImageIds);
    expect(summary.content?.[summary.content.length - 1]).toEqual({
      type: "image",
      attrs: { attachmentId: "image.png" },
    });
  });
});
