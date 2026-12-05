import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useFileUpload } from "./useFileUpload";

import { appendTrailingImages } from "~/session/summary-trailing-images";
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
});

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
});
