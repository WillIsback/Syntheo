import type {
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import { tool } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV3 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Images du dossier lues par le chat (issue 806), avec le vrai ToolLoopAgent,
// le vrai transport et le vrai outil read_folder_material : seuls le modèle,
// les réglages enregistrés, le catalogue du dossier et la lecture disque sont
// simulés. L'image doit arriver au modèle en partie `file` du dernier
// message de l'utilisateur, pendant ce tour seulement, sans jamais passer
// par la sortie de l'outil.

const mocks = vi.hoisted(() => ({
  folderAttachmentRead: vi.fn(),
  loadFolderMaterial: vi.fn(),
  getStoredSettingValues: vi.fn(),
  getStoredAiProvider: vi.fn(),
}));

vi.mock("@syntheo/plugin-template", () => ({
  commands: { render: vi.fn() },
}));

vi.mock("~/settings/queries", () => ({
  getStoredSettingValues: mocks.getStoredSettingValues,
}));

vi.mock("~/settings/providers", () => ({
  getStoredAiProvider: mocks.getStoredAiProvider,
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: { folderAttachmentRead: mocks.folderAttachmentRead },
}));

vi.mock("~/session/folder-attachments", () => ({
  diskAttachmentId: (relativePath: string) =>
    relativePath.split("/").pop() ?? relativePath,
  loadFolderMaterial: mocks.loadFolderMaterial,
}));

import type { ContextRef } from "../context/entities";
import { buildReadFolderMaterialTool } from "../tools/folder-materials";
import {
  bytesOf,
  imageMaterial,
  SERVER,
  storedSettings,
} from "../tools/folder-materials-test-helpers";
import type { SyntheoUIMessage } from "../types";
import { CustomChatTransport } from "./index";

import { bytesToBase64 } from "~/ai/image-budget";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const IMAGE_BYTES = bytesOf(2_000);
const IMAGE_BASE64 = bytesToBase64(IMAGE_BYTES);
const PLAN_BYTES = bytesOf(3_000);

function toolCallTurn(
  calls: Array<{ toolName: string; input: unknown }>,
): LanguageModelV3StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    ...calls.map((call, index): LanguageModelV3StreamPart => ({
      type: "tool-call",
      toolCallId: `call-${index}`,
      toolName: call.toolName,
      input: JSON.stringify(call.input),
    })),
    {
      type: "finish",
      finishReason: { unified: "tool-calls", raw: "tool_calls" },
      usage,
    },
  ];
}

function textTurn(text: string): LanguageModelV3StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
  ];
}

function scriptedModel(turns: LanguageModelV3StreamPart[][]) {
  let turn = 0;
  return new MockLanguageModelV3({
    doStream: () =>
      Promise.resolve({
        stream: convertArrayToReadableStream(
          turns[Math.min(turn++, turns.length - 1)]!,
        ),
      }),
  });
}

const readImageCall = {
  toolName: "read_folder_material",
  input: { materialId: "mat-schema.png" },
};
const listCall = { toolName: "list_meetings", input: {} };

const folderRef: ContextRef = {
  kind: "folder",
  key: "folder:auto:Projets/Atelier",
  source: "auto-current",
  folderId: "Projets/Atelier",
};

function buildTransport(model: MockLanguageModelV3) {
  return new CustomChatTransport(model, {
    read_folder_material: buildReadFolderMaterialTool({
      getFolderFilter: () => null,
    } as never),
    list_meetings: tool({
      description: "List meetings",
      inputSchema: z.object({}),
      execute: () => Promise.resolve({ meetings: [] }),
    }),
  });
}

function userMessage(id: string, text: string): SyntheoUIMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "text", text }],
    metadata: { contextRefs: [folderRef] },
  };
}

async function send(
  transport: CustomChatTransport,
  messages: SyntheoUIMessage[],
) {
  const stream = await transport.sendMessages({
    abortSignal: undefined,
    chatId: "chat",
    messageId: undefined,
    messages,
    trigger: "submit-message",
  });
  const chunks: Array<{ type: string; [key: string]: unknown }> = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as (typeof chunks)[number]);
  }
  return chunks;
}

type PromptPart = Exclude<
  LanguageModelV3Prompt[number]["content"],
  string
>[number];

function fileParts(prompt: LanguageModelV3Prompt) {
  return prompt.flatMap((message, index) =>
    typeof message.content === "string"
      ? []
      : (message.content as PromptPart[])
          .filter((part) => part.type === "file")
          .map((part) => ({ index, role: message.role, part })),
  );
}

function dataAsBase64(data: unknown): string {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array) return bytesToBase64(Array.from(data));
  return String(data);
}

function lastUserIndex(prompt: LanguageModelV3Prompt): number {
  return prompt.map((message) => message.role).lastIndexOf("user");
}

describe("images du dossier dans le chat (issue 806)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getStoredAiProvider.mockResolvedValue({ base_url: SERVER });
    mocks.getStoredSettingValues.mockResolvedValue(storedSettings("yes"));
    mocks.loadFolderMaterial.mockResolvedValue(imageMaterial());
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: IMAGE_BYTES,
    });
  });

  it("joint l'image au dernier message de l'utilisateur, jamais à la sortie de l'outil", async () => {
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      textTurn("Le schéma montre trois étapes."),
    ]);

    const chunks = await send(buildTransport(model), [
      userMessage("user-1", "Que montre le schéma ?"),
    ]);

    expect(model.doStreamCalls).toHaveLength(2);
    expect(fileParts(model.doStreamCalls[0]!.prompt)).toEqual([]);

    const prompt = model.doStreamCalls[1]!.prompt;
    const files = fileParts(prompt);
    expect(files).toHaveLength(1);
    expect(files[0]!.role).toBe("user");
    expect(files[0]!.index).toBe(lastUserIndex(prompt));
    expect(files[0]!.part).toMatchObject({ mediaType: "image/png" });
    expect(dataAsBase64((files[0]!.part as { data: unknown }).data)).toBe(
      IMAGE_BASE64,
    );
    // Le nom du fichier accompagne l'image, et la question reste en tête.
    const userContent = JSON.stringify(prompt[lastUserIndex(prompt)]);
    expect(userContent).toContain("Que montre le schéma ?");
    expect(userContent).toContain("schema.png");

    // Aucun message de l'utilisateur n'est inséré après le message de
    // l'outil : le tour garde l'alternance user, assistant, tool.
    expect(prompt.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
    ]);
    const toolMessage = JSON.stringify(prompt[2]);
    expect(toolMessage).toContain("attached to the user's message");
    expect(toolMessage).not.toContain(IMAGE_BASE64.slice(0, 64));

    // La sortie diffusée à l'interface (puis enregistrée) ne porte pas
    // l'image.
    const outputs = chunks.filter(
      (chunk) => chunk.type === "tool-output-available",
    );
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.output).toMatchObject({
      readable: true,
      kind: "image",
    });
    const serializedChunks = JSON.stringify(chunks);
    expect(serializedChunks).not.toContain(IMAGE_BASE64.slice(0, 64));
    expect(serializedChunks).not.toContain("base64");
  });

  it("garde l'image une seule fois sur les étapes suivantes du tour", async () => {
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      toolCallTurn([listCall]),
      textTurn("Voici."),
    ]);

    await send(buildTransport(model), [
      userMessage("user-1", "Compare le schéma aux réunions"),
    ]);

    expect(model.doStreamCalls).toHaveLength(3);
    const third = model.doStreamCalls[2]!.prompt;
    const files = fileParts(third);
    expect(files).toHaveLength(1);
    expect(files[0]!.index).toBe(lastUserIndex(third));
    expect(third[third.length - 1]!.role).toBe("tool");
  });

  it("ne reprend pas l'image au tour suivant", async () => {
    // Même transport pour les deux tours, comme dans l'application. Au
    // second tour, le modèle appelle un outil sous le même identifiant
    // (« call-0 ») que la lecture du premier : un magasin partagé entre les
    // tours y joindrait l'image.
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      textTurn("Le schéma montre trois étapes."),
      toolCallTurn([listCall]),
      textTurn("Aucune réunion."),
    ]);
    const transport = buildTransport(model);
    await send(transport, [userMessage("user-1", "Que montre le schéma ?")]);
    expect(fileParts(model.doStreamCalls[1]!.prompt)).toHaveLength(1);

    await send(transport, [
      userMessage("user-1", "Que montre le schéma ?"),
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-read_folder_material",
            toolCallId: "call-0",
            state: "output-available",
            input: { materialId: "mat-schema.png" },
            output: {
              status: "ok",
              materialId: "mat-schema.png",
              filename: "schema.png",
              readable: true,
              kind: "image",
              message: "The image is attached to the user's message",
            },
          },
          { type: "text", text: "Le schéma montre trois étapes." },
        ] as SyntheoUIMessage["parts"],
      },
      userMessage("user-2", "Et les réunions ?"),
    ]);

    expect(model.doStreamCalls).toHaveLength(4);
    for (const call of model.doStreamCalls.slice(2)) {
      expect(fileParts(call.prompt)).toEqual([]);
    }
  });

  it("dit au modèle qu'il ne lit pas les images quand le réglage est sur Non", async () => {
    mocks.getStoredSettingValues.mockResolvedValue(storedSettings("no"));
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      textTurn("Ce modèle ne lit pas les images."),
    ]);

    const chunks = await send(buildTransport(model), [
      userMessage("user-1", "Que montre le schéma ?"),
    ]);

    expect(fileParts(model.doStreamCalls[1]!.prompt)).toEqual([]);
    expect(mocks.folderAttachmentRead).not.toHaveBeenCalled();
    const output = chunks.find(
      (chunk) => chunk.type === "tool-output-available",
    )?.output as { readable: boolean; message: string };
    expect(output.readable).toBe(false);
    expect(output.message).toContain("The model reads images");
  });

  it("joint au message de l'utilisateur une question envoyée en texte seul", async () => {
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      textTurn("Voici."),
    ]);

    await send(buildTransport(model), [
      userMessage("user-1", "Décris le schéma"),
    ]);

    const prompt = model.doStreamCalls[1]!.prompt;
    const user = prompt[lastUserIndex(prompt)]!;
    expect(Array.isArray(user.content)).toBe(true);
    const parts = user.content as PromptPart[];
    expect(parts[0]).toMatchObject({ type: "text", text: "Décris le schéma" });
    expect(parts[parts.length - 1]).toMatchObject({ type: "file" });
  });

  // Identifiant d'appel réutilisé (ici « call-0 » à chaque étape, comme les
  // serveurs qui numérotent les appels de chaque réponse) : l'image de la
  // première étape, annoncée « attached », reste jointe à côté de la seconde.
  it("joint les deux images lues sous un même identifiant à deux étapes", async () => {
    mocks.loadFolderMaterial.mockImplementation(
      (_folderPath: string, materialId: string) =>
        Promise.resolve(imageMaterial(materialId.slice("mat-".length))),
    );
    mocks.folderAttachmentRead.mockImplementation(
      (_folderPath: string, diskId: string) =>
        Promise.resolve({
          status: "ok",
          data: diskId === "plan.png" ? PLAN_BYTES : IMAGE_BYTES,
        }),
    );
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      toolCallTurn([
        {
          toolName: "read_folder_material",
          input: { materialId: "mat-plan.png" },
        },
      ]),
      textTurn("Voici."),
    ]);

    await send(buildTransport(model), [
      userMessage("user-1", "Compare le schéma et le plan"),
    ]);

    const third = model.doStreamCalls[2]!.prompt;
    const files = fileParts(third);
    expect(
      files.map((file) => dataAsBase64((file.part as { data: unknown }).data)),
    ).toEqual([IMAGE_BASE64, bytesToBase64(PLAN_BYTES)]);
    expect(files.every((file) => file.index === lastUserIndex(third))).toBe(
      true,
    );
  });

  it("joint une seule fois la même image lue deux fois dans une étape", async () => {
    const model = scriptedModel([
      toolCallTurn([readImageCall, readImageCall]),
      textTurn("Voici."),
    ]);

    await send(buildTransport(model), [
      userMessage("user-1", "Que montre le schéma ?"),
    ]);

    expect(fileParts(model.doStreamCalls[1]!.prompt)).toHaveLength(1);
  });

  it("transmet au modèle le type lu dans le fichier, pas celui de son nom", async () => {
    mocks.folderAttachmentRead.mockResolvedValue({
      status: "ok",
      data: bytesOf(2_000, [0xff, 0xd8, 0xff, 0xe0]),
    });
    const model = scriptedModel([
      toolCallTurn([readImageCall]),
      textTurn("Voici."),
    ]);

    await send(buildTransport(model), [
      userMessage("user-1", "Que montre le schéma ?"),
    ]);

    const files = fileParts(model.doStreamCalls[1]!.prompt);
    expect(files).toHaveLength(1);
    expect(files[0]!.part).toMatchObject({ mediaType: "image/jpeg" });
  });
});
