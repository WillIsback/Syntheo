import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { FolderImageStore } from "../tools/folder-image-store";
import { attachFolderImages } from "./folder-images";

// Jonction des images du dossier au dernier message de l'utilisateur
// (issue 806).

function storeWith(
  entries: Array<{
    toolCallId: string;
    filename: string;
    base64: string;
    materialId?: string;
    mimeType?: string;
  }>,
) {
  const store = new FolderImageStore();
  for (const entry of entries) {
    const reserved = store.reserve(100);
    if (!reserved.ok) throw new Error("reservation refused");
    store.commit(reserved.reservation, entry.toolCallId, {
      base64: entry.base64,
      mimeType: entry.mimeType ?? "image/png",
      filename: entry.filename,
      materialId: entry.materialId ?? `mat-${entry.filename}`,
    });
  }
  return store;
}

function label(filename: string, materialId = `mat-${filename}`) {
  return {
    type: "text",
    text: `[Folder image: ${filename}, materialId ${materialId}]`,
  };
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
        label("a.png"),
        { type: "file", data: "QUFB", mediaType: "image/png" },
        label("b.png"),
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
        label("a.png"),
        { type: "file", data: "QUFB", mediaType: "image/png" },
      ],
    });
  });

  it("joint les images d'un identifiant d'appel réutilisé d'une étape à l'autre", () => {
    const store = storeWith([
      { toolCallId: "call-0", filename: "a.png", base64: "QUFB" },
      { toolCallId: "call-0", filename: "b.png", base64: "QkJC" },
    ]);
    const messages: ModelMessage[] = [
      { role: "user", content: "Compare" },
      assistantCall,
      toolResults("call-0"),
      assistantCall,
      toolResults("call-0"),
    ];

    expect(attachFolderImages(messages, store)[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Compare" },
        label("a.png"),
        { type: "file", data: "QUFB", mediaType: "image/png" },
        label("b.png"),
        { type: "file", data: "QkJC", mediaType: "image/png" },
      ],
    });
  });

  it("joint une seule fois la même image relue dans le tour", () => {
    const store = storeWith([
      { toolCallId: "appel-1", filename: "a.png", base64: "QUFB" },
      { toolCallId: "appel-2", filename: "a.png", base64: "QUFB" },
    ]);
    const messages: ModelMessage[] = [
      { role: "user", content: "Regarde" },
      assistantCall,
      toolResults("appel-1", "appel-2"),
    ];

    expect(attachFolderImages(messages, store)[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Regarde" },
        label("a.png"),
        { type: "file", data: "QUFB", mediaType: "image/png" },
      ],
    });
  });

  it("distingue deux images de même nom venues de deux dossiers", () => {
    const store = storeWith([
      {
        toolCallId: "appel-1",
        filename: "photo.png",
        base64: "QUFB",
        materialId: "mat-1",
      },
      {
        toolCallId: "appel-2",
        filename: "photo.png",
        base64: "QkJC",
        materialId: "mat-2",
      },
    ]);
    const messages: ModelMessage[] = [
      { role: "user", content: "Compare" },
      assistantCall,
      toolResults("appel-1", "appel-2"),
    ];

    const content = (
      attachFolderImages(messages, store)[0] as {
        content: unknown[];
      }
    ).content;
    expect(content).toEqual([
      { type: "text", text: "Compare" },
      label("photo.png", "mat-1"),
      { type: "file", data: "QUFB", mediaType: "image/png" },
      label("photo.png", "mat-2"),
      { type: "file", data: "QkJC", mediaType: "image/png" },
    ]);
  });

  it("envoie le type MIME enregistré dans le magasin", () => {
    const store = storeWith([
      {
        toolCallId: "appel-1",
        filename: "photo.png",
        base64: "QUFB",
        mimeType: "image/jpeg",
      },
    ]);
    const messages: ModelMessage[] = [
      { role: "user", content: "Décris" },
      assistantCall,
      toolResults("appel-1"),
    ];

    expect(attachFolderImages(messages, store)[0]).toMatchObject({
      content: [
        { type: "text", text: "Décris" },
        label("photo.png"),
        { type: "file", data: "QUFB", mediaType: "image/jpeg" },
      ],
    });
  });
});
