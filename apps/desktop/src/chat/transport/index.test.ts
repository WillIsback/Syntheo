import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agentStream: vi.fn(),
  smoothStream: vi.fn(),
  streamTransform: vi.fn(),
  agentOptions: vi.fn(),
  renderTemplate: vi.fn(),
}));

vi.mock("@syntheo/plugin-template", () => ({
  commands: { render: mocks.renderTemplate },
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  smoothStream: mocks.smoothStream,
  ToolLoopAgent: class {
    constructor(options: unknown) {
      mocks.agentOptions(options);
    }
    stream = mocks.agentStream;
  },
}));

import type { ContextRef } from "../context/entities";
import { FolderImageStore } from "../tools/folder-image-store";
import { MAX_TOOL_STEPS, MESSAGE_WINDOW_THRESHOLD } from "./helpers";
import { CustomChatTransport } from "./index";

describe("CustomChatTransport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.smoothStream.mockReturnValue(mocks.streamTransform);
    mocks.agentStream.mockResolvedValue({
      stream: new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    });
  });

  it("streams chat responses word by word instead of waiting for newlines", async () => {
    const transport = new CustomChatTransport({} as never, {});

    await transport.sendMessages({
      abortSignal: new AbortController().signal,
      chatId: "chat-1",
      messageId: undefined,
      messages: [
        {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text: "Summarize this meeting" }],
        },
      ],
      trigger: "submit-message",
    });

    expect(mocks.smoothStream).toHaveBeenCalledWith({
      chunking: "word",
    });
    expect(mocks.agentStream).toHaveBeenCalledWith(
      expect.objectContaining({
        experimental_transform: mocks.streamTransform,
      }),
    );
  });

  it("reserves a final report step and retains the request and completed batches", async () => {
    const transport = new CustomChatTransport({} as never, {});
    await transport.sendMessages({
      chatId: "folder-chat",
      abortSignal: undefined,
      messageId: undefined,
      messages: [
        {
          id: "organize",
          role: "user",
          parts: [
            { type: "text", text: "Move every DEFCON 1 meeting into defcons" },
          ],
        },
      ],
      trigger: "submit-message",
    });
    const { stopWhen, prepareStep } = mocks.agentOptions.mock.calls[0]![0];
    expect(
      await stopWhen({
        steps: Array.from({ length: MAX_TOOL_STEPS - 1 }, () => ({})),
      }),
    ).toBe(false);
    expect(
      await stopWhen({
        steps: Array.from({ length: MAX_TOOL_STEPS }, () => ({})),
      }),
    ).toBe(true);

    await expect(
      prepareStep({
        initialMessages: [],
        responseMessages: [],
        stepNumber: MAX_TOOL_STEPS - 1,
      }),
    ).resolves.toMatchObject({
      toolChoice: "none",
      instructions: expect.stringContaining("next unprocessed offset"),
    });
    await expect(
      prepareStep({
        initialMessages: [],
        responseMessages: [],
        stepNumber: MAX_TOOL_STEPS - 2,
      }),
    ).resolves.toEqual({});

    const currentTurn = [
      { role: "user", content: "Move every DEFCON 1 meeting into defcons" },
      ...Array.from({ length: MESSAGE_WINDOW_THRESHOLD }, (_, index) => ({
        role: index % 2 === 0 ? "assistant" : "tool",
        content: `Batch ${index}`,
      })),
    ];
    await expect(
      prepareStep({
        stepNumber: 1,
        initialMessages: [
          { role: "user", content: "Old conversation" },
          currentTurn[0],
        ],
        responseMessages: currentTurn.slice(1),
      }),
    ).resolves.toEqual({ messages: currentTurn });
  });

  describe("folder images in prepareStep (issue 806)", () => {
    const image = {
      base64: "iVBORw0KGgo=",
      mimeType: "image/png",
      filename: "schema.png",
      materialId: "mat-schema.png",
    };

    async function prepareStepWithImage() {
      const transport = new CustomChatTransport({} as never, {
        read_folder_material: {} as never,
      });
      await transport.sendMessages({
        chatId: "chat-1",
        abortSignal: undefined,
        messageId: undefined,
        messages: [
          {
            id: "user-1",
            role: "user",
            parts: [{ type: "text", text: "Que montre le schéma ?" }],
          },
        ],
        trigger: "submit-message",
      });
      const { prepareStep, toolsContext } =
        mocks.agentOptions.mock.calls[0]![0];
      const store: FolderImageStore =
        toolsContext.read_folder_material.folderImages;
      const reserved = store.reserve(100);
      if (!reserved.ok) throw new Error("reservation refused");
      expect(store.commit(reserved.reservation, "call-img", image)).toBe(true);
      return prepareStep;
    }

    const toolTurn = (toolCallId: string) => [
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId,
            toolName: "read_folder_material",
            input: {},
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId,
            toolName: "read_folder_material",
            output: { type: "json", value: { readable: true } },
          },
        ],
      },
    ];

    it("attaches the image to the last user message under the threshold", async () => {
      const prepareStep = await prepareStepWithImage();
      const user = { role: "user", content: "Que montre le schéma ?" };
      const result = await prepareStep({
        stepNumber: 1,
        initialMessages: [{ role: "user", content: "Avant" }, user],
        responseMessages: toolTurn("call-img"),
      });

      expect(result).toEqual({
        messages: [
          { role: "user", content: "Avant" },
          {
            role: "user",
            content: [
              { type: "text", text: "Que montre le schéma ?" },
              {
                type: "text",
                text: "[Folder image: schema.png, materialId mat-schema.png]",
              },
              { type: "file", data: image.base64, mediaType: "image/png" },
            ],
          },
          ...toolTurn("call-img"),
        ],
      });
      // Le message d'origine reste intact pour les étapes suivantes.
      expect(user.content).toBe("Que montre le schéma ?");
    });

    it("keeps today's shapes when no tool result of the turn has an image", async () => {
      const prepareStep = await prepareStepWithImage();
      // Résultat d'un tour précédent : avant le dernier message de
      // l'utilisateur, il n'est pas du tour.
      await expect(
        prepareStep({
          stepNumber: 1,
          initialMessages: [
            { role: "user", content: "Avant" },
            ...toolTurn("call-img"),
            { role: "user", content: "Et ensuite ?" },
          ],
          responseMessages: toolTurn("call-other"),
        }),
      ).resolves.toEqual({});
    });

    it("keeps the final report and the window with the image", async () => {
      const prepareStep = await prepareStepWithImage();
      const filler = Array.from(
        { length: MESSAGE_WINDOW_THRESHOLD },
        (_, index) => ({
          role: index % 2 === 0 ? "assistant" : "tool",
          content: `Batch ${index}`,
        }),
      );
      const result = await prepareStep({
        stepNumber: MAX_TOOL_STEPS - 1,
        initialMessages: [
          { role: "user", content: "Old conversation" },
          { role: "user", content: "Que montre le schéma ?" },
        ],
        responseMessages: [...toolTurn("call-img"), ...filler],
      });

      expect(result).toMatchObject({
        toolChoice: "none",
        instructions: expect.stringContaining("next unprocessed offset"),
      });
      expect(result.messages[0]).toEqual({
        role: "user",
        content: [
          { type: "text", text: "Que montre le schéma ?" },
          {
            type: "text",
            text: "[Folder image: schema.png, materialId mat-schema.png]",
          },
          { type: "file", data: image.base64, mediaType: "image/png" },
        ],
      });
      expect(result.messages).toHaveLength(1 + 2 + MESSAGE_WINDOW_THRESHOLD);
    });
  });

  it("keeps earlier notes, marks the note from the latest message as current, and pins tools to it", async () => {
    mocks.renderTemplate.mockResolvedValue({ status: "ok", data: "CONTEXT" });
    const resolveContextRef = vi.fn(async (ref: ContextRef) =>
      ref.kind === "session"
        ? {
            kind: "session" as const,
            context: {
              sessionId: ref.sessionId,
              title: ref.sessionId,
              date: null,
              rawContent: null,
              enhancedContent: null,
              meetingChat: null,
              transcript: null,
              participants: [],
              event: null,
            },
          }
        : null,
    );
    const transport = new CustomChatTransport(
      {} as never,
      { edit_memo: {} as never, move_meetings: {} as never },
      undefined,
      resolveContextRef,
    );
    const autoRef = (sessionId: string): ContextRef => ({
      kind: "session",
      key: `session:auto:${sessionId}`,
      source: "auto-current",
      sessionId,
    });

    await transport.sendMessages({
      chatId: "chat-1",
      abortSignal: undefined,
      messageId: undefined,
      messages: [
        {
          id: "user-new-first",
          role: "user",
          parts: [{ type: "text", text: "q about new" }],
          metadata: { contextRefs: [autoRef("new")] },
        },
        {
          id: "user-old",
          role: "user",
          parts: [{ type: "text", text: "q about old" }],
          metadata: { contextRefs: [autoRef("old")] },
        },
        {
          id: "user-new",
          role: "user",
          parts: [{ type: "text", text: "q about this note" }],
          metadata: {
            contextRefs: [
              autoRef("new"),
              {
                kind: "session",
                key: "session:manual:new",
                source: "manual",
                sessionId: "new",
              },
            ],
          },
        },
      ],
      trigger: "submit-message",
    });

    expect(mocks.renderTemplate).toHaveBeenCalledWith({
      contextBlock: {
        contexts: [
          expect.objectContaining({ sessionId: "old" }),
          expect.objectContaining({ sessionId: "new" }),
        ],
        currentSessionId: "new",
      },
    });
    // Magasin d'images du tour fourni sans condition, le même pour tous les
    // outils (issue 806).
    const pinned = {
      currentSessionId: "new",
      mentionedFolderPaths: [],
      folderImages: expect.any(FolderImageStore),
    };
    expect(mocks.agentOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        toolsContext: { edit_memo: pinned, move_meetings: pinned },
      }),
    );
    const { toolsContext } = mocks.agentOptions.mock.calls[0]![0];
    expect(toolsContext.edit_memo.folderImages).toBe(
      toolsContext.move_meetings.folderImages,
    );
  });

  describe("folders passed to tools", () => {
    const folderRef = (
      folderId: string,
      source: "manual" | "auto-current",
    ): ContextRef => ({
      kind: "folder",
      key: `folder:${source === "manual" ? "manual" : "auto"}:${folderId}`,
      source,
      folderId,
    });

    async function toolFoldersFor(contextRefsByMessage: ContextRef[][]) {
      mocks.renderTemplate.mockResolvedValue({ status: "ok", data: "" });
      const transport = new CustomChatTransport({} as never, {
        read_folder_material: {} as never,
      });
      await transport.sendMessages({
        chatId: "chat-1",
        abortSignal: undefined,
        messageId: undefined,
        messages: contextRefsByMessage.flatMap((contextRefs, index) => [
          {
            id: `user-${index}`,
            role: "user" as const,
            parts: [{ type: "text" as const, text: `question ${index}` }],
            metadata: { contextRefs },
          },
          {
            id: `assistant-${index}`,
            role: "assistant" as const,
            parts: [{ type: "text" as const, text: `answer ${index}` }],
          },
        ]),
        trigger: "submit-message",
      });
      const { toolsContext } = mocks.agentOptions.mock.calls[0]![0];
      return toolsContext.read_folder_material.mentionedFolderPaths;
    }

    it("passes the folder page folder of the latest message", async () => {
      await expect(
        toolFoldersFor([[folderRef("Projets/Atelier", "auto-current")]]),
      ).resolves.toEqual(["Projets/Atelier"]);
    });

    it("prefers folders mentioned in the latest message", async () => {
      await expect(
        toolFoldersFor([
          [
            folderRef("Projets/Atelier", "auto-current"),
            folderRef("Archives/Salon", "manual"),
          ],
        ]),
      ).resolves.toEqual(["Archives/Salon"]);
    });

    it("ignores a folder page folder from an earlier message", async () => {
      await expect(
        toolFoldersFor([[folderRef("Projets/Atelier", "auto-current")], []]),
      ).resolves.toEqual([]);
    });
  });
});
