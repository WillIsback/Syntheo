import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { FolderImageStore } from "../tools/folder-image-store";
import { attachFolderImages } from "./folder-images";

// Jonction des images du dossier au dernier message de l'utilisateur
// (issue 806).

function storeWith(
  entries: Array<{ toolCallId: string; filename: string; base64: string }>,
) {
  const store = new FolderImageStore();
  for (const entry of entries) {
    const reserved = store.reserve(100);
    if (!reserved.ok) throw new Error("reservation refused");
    store.commit(reserved.reservation, entry.toolCallId, {
      base64: entry.base64,
      mimeType: "image/png",
      filename: entry.filename,
    });
  }
  return store;
}

function toolResults(...toolCallIds: string[]): ModelMessage {
  return {
    role: "tool",
    content: toolCallIds.map((toolCallId) => ({
      type: "tool-result" as const,
      toolCallId,
      toolName: "read_folder_material",
      output: { type: "json" as const, value: { readable: true } },
    })),
  };
}

const assistantCall: ModelMessage = {
  role: "assistant",
  content: [{ type: "text", text: "Je regarde." }],
};

describe("attachFolderImages (issue 806)", () => {
  it("renvoie le même tableau sans magasin, magasin vide ou sans résultat du tour", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Question" },
      assistantCall,
      toolResults("appel-1"),
    ];
    expect(attachFolderImages(messages, undefined)).toBe(messages);
    expect(attachFolderImages(messages, new FolderImageStore())).toBe(messages);
    const other = storeWith([
      { toolCallId: "appel-2", filename: "a.png", base64: "QUFB" },
    ]);
    expect(attachFolderImages(messages, other)).toBe(messages);
    expect(attachFolderImages([toolResults("appel-2")], other)).toEqual([
      toolResults("appel-2"),
    ]);
  });

  it("joint les images dans l'ordre des résultats, une fois chacune, sans rien insérer après l'outil", () => {
    const store = storeWith([
      { toolCallId: "appel-2", filename: "b.png", base64: "QkJC" },
      { toolCallId: "appel-1", filename: "a.png", base64: "QUFB" },
    ]);
    const user: ModelMessage = {
      role: "user",
      content: [{ type: "text", text: "Compare" }],
    };
    const messages: ModelMessage[] = [
      user,
      assistantCall,
      toolResults("appel-1", "appel-1"),
      assistantCall,
      toolResults("appel-2"),
    ];

    const result = attachFolderImages(messages, store);

    expect(result).not.toBe(messages);
    expect(result.map((message) => message.role)).toEqual(
      messages.map((message) => message.role),
    );
    expect(result.slice(1)).toEqual(messages.slice(1));
    expect(result[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Compare" },
        { type: "text", text: "[Folder image: a.png]" },
        { type: "file", data: "QUFB", mediaType: "image/png" },
        { type: "text", text: "[Folder image: b.png]" },
        { type: "file", data: "QkJC", mediaType: "image/png" },
      ],
    });
    // Message d'origine intact.
    expect(user.content).toHaveLength(1);
  });

  it("vise le dernier message de l'utilisateur, pas un plus ancien", () => {
    const store = storeWith([
      { toolCallId: "appel-1", filename: "a.png", base64: "QUFB" },
    ]);
    const messages: ModelMessage[] = [
      { role: "user", content: "Ancienne question" },
      { role: "assistant", content: "Réponse" },
      { role: "user", content: "Nouvelle question" },
      assistantCall,
      toolResults("appel-1"),
    ];

    const result = attachFolderImages(messages, store);

    expect(result[0]).toBe(messages[0]);
    expect(result[2]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Nouvelle question" },
        { type: "text", text: "[Folder image: a.png]" },
        { type: "file", data: "QUFB", mediaType: "image/png" },
      ],
    });
  });
});
