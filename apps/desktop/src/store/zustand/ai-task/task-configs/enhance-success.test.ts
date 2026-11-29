import type { LanguageModel } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json2md, md2json } from "@syntheo/editor/markdown";

import type { TaskConfig } from ".";
import { enhanceSuccess, runEnhanceSuccess } from "./enhance-success";

import { useLiveTitle } from "~/store/zustand/live-title";

const mocks = vi.hoisted(() => ({
  dispatchEvent: vi.fn(),
  recordSummaryEvent: vi.fn(),
  loadSessionContentSnapshot: vi.fn(),
  playCompletionSound: vi.fn(),
  persistGeneratedEnhancedNote: vi.fn().mockResolvedValue(undefined),
  persistGeneratedTitle: vi.fn().mockResolvedValue(true),
  prepareGeneratedSummary: vi.fn(),
  composeGeneratedSummary: vi.fn(),
}));

vi.mock("@syntheo/plugin-template", () => ({
  commands: {
    prepareGeneratedSummary: mocks.prepareGeneratedSummary,
    composeGeneratedSummary: mocks.composeGeneratedSummary,
  },
}));

vi.mock("@syntheo/plugin-local-api", () => ({
  commands: { dispatchEvent: mocks.dispatchEvent },
}));

vi.mock("~/mesure/beta", () => ({
  recordSummaryEvent: mocks.recordSummaryEvent,
}));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("~/shared/completion-sound", () => ({
  playCompletionSound: mocks.playCompletionSound,
}));

vi.mock("~/shared/notification-policy", () => ({
  shouldShowNotification: vi.fn().mockResolvedValue(true),
}));

vi.mock("~/cloud-api/client", () => ({
  syncCloudApiSnapshotBestEffort: vi.fn(),
}));

vi.mock("~/session/content-mutations", () => ({
  persistGeneratedEnhancedNote: mocks.persistGeneratedEnhancedNote,
}));

vi.mock("./title-success", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./title-success")>()),
  persistGeneratedTitle: mocks.persistGeneratedTitle,
}));

type EnhanceSuccessParams = Parameters<
  NonNullable<TaskConfig<"enhance">["onSuccess"]>
>[0];

function createSnapshot(title = "") {
  return {
    sessionId: "session-1",
    ownerUserId: "user-1",
    title,
    createdAt: "2026-07-10T00:00:00.000Z",
    event: null,
    eventId: null,
    rawNoteId: "session-1",
    rawTemplateId: "",
    rawContent: "",
    rawContentFormat: "prosemirror_json",
    rawMarkdown: "",
    enhancedNotes: [
      {
        id: "note-1",
        title: "",
        markdown: "",
        content: "old content",
        contentFormat: "markdown",
        templateId: "",
        position: 0,
      },
    ],
    transcripts: [],
    participants: [],
  };
}

function createTransformedArgs(): EnhanceSuccessParams["transformedArgs"] {
  return {
    language: "en",
    formatOverride: "",
    session: {
      title: "Weekly Review",
      startedAt: null,
      endedAt: null,
      event: null,
    },
    participants: [],
    template: null,
    preMeetingMemo: "",
    postMeetingMemo: "",
    transcripts: [],
    imageContext: [],
    lengthPolicy: null,
    dictionaryTerms: [],
  };
}

function createParams(
  overrides: Partial<EnhanceSuccessParams> = {},
): EnhanceSuccessParams {
  return {
    taskId: "note-1-enhance",
    text: "# Summary\n\n- Point",
    model: {} as LanguageModel,
    args: {
      sessionId: "session-1",
      enhancedNoteId: "note-1",
      templateId: undefined,
    },
    transformedArgs: createTransformedArgs(),
    signal: new AbortController().signal,
    startTask: vi.fn().mockResolvedValue(undefined),
    getTaskState: vi.fn().mockReturnValue(undefined),
    ...overrides,
  };
}

describe("enhanceSuccess.onSuccess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLiveTitle.setState({ titles: {} });
    mocks.loadSessionContentSnapshot.mockResolvedValue(createSnapshot());
    mocks.persistGeneratedEnhancedNote.mockResolvedValue(undefined);
    mocks.persistGeneratedTitle.mockResolvedValue(true);
    mocks.dispatchEvent.mockResolvedValue({ status: "ok", data: 0 });
    mocks.prepareGeneratedSummary
      .mockReset()
      .mockImplementation(async ({ text }) => ({
        status: "ok",
        data: text.trim()
          ? {
              text,
              tag_names: [],
              text_with_tags: text,
            }
          : null,
      }));
    mocks.composeGeneratedSummary
      .mockReset()
      .mockImplementation(async ({ text }) => ({
        status: "ok",
        data: text,
      }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves the fingerprint of the note the summary was generated from", async () => {
    await enhanceSuccess.onSuccess?.(
      createParams({
        transformedArgs: {
          ...createTransformedArgs(),
          sourceNoteFingerprint: "v1:note",
        },
      }),
    );

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledWith(
      expect.objectContaining({ sourceNoteFingerprint: "v1:note" }),
    );
  });

  // Issue 417 : les balises de provenance ne sortent jamais. Elles sont
  // retirées avant le titre, les étiquettes et l'enregistrement ; seuls les
  // passages appuyés par la note sont gardés, à part du corps.
  it("removes the note marks before anything else and keeps the backed passages apart", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...createSnapshot(),
      rawContent: JSON.stringify(md2json("rdv Mme Kowalczyk\n\nbudget 50k ok")),
    });
    const startTask = vi.fn().mockResolvedValue(undefined);

    await enhanceSuccess.onSuccess?.(
      createParams({
        text: "# Réunion\n\n- Le fournisseur démarre en mai ; ⟦Mme Kowalczyk⟧ enverra le contrat.\n- ⟦Mme Kovalchik⟧ valide ⟦le budget de 50k⟧ et ⟦mal fermé",
        startTask,
      }),
    );

    const cleanText =
      "# Réunion\n\n- Le fournisseur démarre en mai ; Mme Kowalczyk enverra le contrat.\n- Mme Kovalchik valide le budget de 50k et mal fermé";
    expect(mocks.prepareGeneratedSummary).toHaveBeenCalledWith(
      expect.objectContaining({ text: cleanText }),
    );
    expect(startTask.mock.calls[0]?.[1]?.args.enhancedNote).toBe(cleanText);
    const persisted = mocks.persistGeneratedEnhancedNote.mock.calls[0]?.[0];
    expect(persisted.note.nextContent).not.toMatch(/[⟦⟧]/);
    // Ce que lisent l'export, la copie, le chat, le MCP et la sync de fichiers.
    expect(json2md(JSON.parse(persisted.note.nextContent))).toContain(
      "Mme Kowalczyk enverra le contrat",
    );
    expect(json2md(JSON.parse(persisted.note.nextContent))).not.toMatch(/[⟦⟧]/);
    expect(persisted.notePassages).toEqual([
      "Mme Kowalczyk",
      "le budget de 50k",
    ]);
  });

  it("records no passages when the model marked nothing", async () => {
    await enhanceSuccess.onSuccess?.(createParams());

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledWith(
      expect.objectContaining({ notePassages: null }),
    );
  });

  it("persists generated content and tags through one guarded SQLite write", async () => {
    const params = createParams({
      text: "# Summary\n\nDiscussed #Launch.",
      transformedArgs: {
        ...createTransformedArgs(),
        preMeetingMemo: "Prep #prep #Launch",
      },
    });
    mocks.prepareGeneratedSummary.mockResolvedValueOnce({
      status: "ok",
      data: {
        text: "# Summary\n\nDiscussed #Launch.",
        tag_names: ["launch", "prep"],
        text_with_tags: "# Summary\n\nDiscussed #Launch.\n\n#launch #prep",
      },
    });

    await enhanceSuccess.onSuccess?.(params);

    expect(mocks.prepareGeneratedSummary).toHaveBeenCalledWith({
      text: "# Summary\n\nDiscussed #Launch.",
      tag_sources: ["Prep #prep #Launch", ""],
    });
    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledWith({
      sessionId: "session-1",
      ownerUserId: "user-1",
      note: {
        id: "note-1",
        currentContent: "old content",
        currentContentFormat: "markdown",
        nextContent: expect.any(String),
      },
      tagNames: ["launch", "prep"],
      notePassages: null,
    });
    expect(mocks.composeGeneratedSummary).toHaveBeenCalledWith({
      text: "# Summary\n\nDiscussed #Launch.",
      title: null,
      tag_names: ["launch", "prep"],
    });
    expect(params.startTask).toHaveBeenCalledWith(
      "session-1-title",
      expect.objectContaining({
        args: expect.objectContaining({
          enhancedNote: "# Summary\n\nDiscussed #Launch.\n\n#launch #prep",
        }),
      }),
    );
  });

  // Issue 804 : le repère « [Image N] » recopié par le modèle redevient
  // l'image de la note, désignée par sa pièce jointe (nom de fichier).
  describe("image markers", () => {
    const imageArgs = (): EnhanceSuccessParams["transformedArgs"] => ({
      ...createTransformedArgs(),
      imageContext: [
        {
          base64: "aGVsbG8=",
          mimeType: "image/jpeg",
          filename: "capture (1).png",
          attachmentId: "capture (1).png",
        },
        { base64: "abc123", mimeType: "image/png" },
      ],
    });
    const persistedBody = () =>
      JSON.parse(
        mocks.persistGeneratedEnhancedNote.mock.calls[0]?.[0].note.nextContent,
      );

    it("puts the attached image where the model kept its marker", async () => {
      await enhanceSuccess.onSuccess?.(
        createParams({
          text: "# Architecture\n\n- Schéma validé.\n\n⟦[Image 1]⟧\n\n[Image 2]\n\n- Suite.",
          transformedArgs: imageArgs(),
        }),
      );

      const body = persistedBody();
      expect(body.content).toEqual([
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "Architecture" }],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Schéma validé." }],
                },
              ],
            },
          ],
        },
        { type: "image", attrs: { attachmentId: "capture (1).png" } },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Suite." }],
                },
              ],
            },
          ],
        },
      ]);
      // Le repère balisé n'est pas un passage de la note.
      expect(
        mocks.persistGeneratedEnhancedNote.mock.calls[0]?.[0].notePassages,
      ).toEqual([]);
    });

    it("still drops an image address the model wrote", async () => {
      await enhanceSuccess.onSuccess?.(
        createParams({
          text: "# Notes\n\n![schéma](attachment://capture%20%281%29.png)\n\n![ext](https://exemple.fr/a.png)",
          transformedArgs: imageArgs(),
        }),
      );

      expect(JSON.stringify(persistedBody())).not.toContain('"image"');
    });

    it("saves the same body as before when the model kept no marker", async () => {
      const text = "# Summary\n\n- Point\n\n[Image 1] au fil du texte.";
      await enhanceSuccess.onSuccess?.(
        createParams({ text, transformedArgs: imageArgs() }),
      );

      expect(persistedBody()).toEqual(
        md2json(text, { stripRemoteImages: true }),
      );
    });
  });

  it("reports persistence only after generated content is saved", async () => {
    const onPersisted = vi.fn();

    await runEnhanceSuccess({
      ...createParams(),
      onPersisted,
    });

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledOnce();
    expect(onPersisted).toHaveBeenCalledOnce();
    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledBefore(
      onPersisted,
    );
  });

  // Bêta (issue 672) : seul un envoi réel par webhook compte comme partage.
  it("records a share only when a webhook received the summary", async () => {
    await runEnhanceSuccess(createParams());
    await vi.waitFor(() => expect(mocks.dispatchEvent).toHaveBeenCalledOnce());
    expect(mocks.recordSummaryEvent).not.toHaveBeenCalled();

    mocks.dispatchEvent.mockResolvedValue({ status: "ok", data: 2 });
    await runEnhanceSuccess(createParams());
    await vi.waitFor(() =>
      expect(mocks.recordSummaryEvent).toHaveBeenCalledWith("shared", "note-1"),
    );
  });

  it("does not report persistence for empty generated content", async () => {
    const onPersisted = vi.fn();

    await runEnhanceSuccess({
      ...createParams({ text: "" }),
      onPersisted,
    });

    expect(mocks.persistGeneratedEnhancedNote).not.toHaveBeenCalled();
    expect(onPersisted).not.toHaveBeenCalled();
  });

  it("uses the durable auto-enhance baseline instead of a later user edit", async () => {
    const snapshot = createSnapshot("Meeting title");
    snapshot.enhancedNotes[0].content = "user edit";
    snapshot.enhancedNotes[0].contentFormat = "prosemirror_json";
    mocks.loadSessionContentSnapshot.mockResolvedValue(snapshot);

    await enhanceSuccess.onSuccess?.(
      createParams({
        args: {
          sessionId: "session-1",
          enhancedNoteId: "note-1",
          templateId: undefined,
          pendingAutoEnhance: {
            generation: "generation-1",
            expectedBody: "old content",
            expectedContentFormat: "markdown",
          },
        },
      }),
    );

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledWith(
      expect.objectContaining({
        note: expect.objectContaining({
          currentContent: "old content",
          currentContentFormat: "markdown",
        }),
        pendingAutoEnhance: {
          generation: "generation-1",
          expectedBody: "old content",
          expectedContentFormat: "markdown",
        },
      }),
    );
  });

  it("waits for a generated title, saves the note, then persists the title", async () => {
    const startTask = vi.fn().mockImplementation(async (_taskId, config) => {
      config.onComplete?.("Generated title");
    });

    await enhanceSuccess.onSuccess?.(createParams({ startTask }));

    expect(startTask).toHaveBeenCalledWith(
      "session-1-title",
      expect.objectContaining({
        taskType: "title",
        args: expect.objectContaining({ skipPersist: true }),
      }),
    );
    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledBefore(
      mocks.persistGeneratedTitle,
    );
    expect(startTask).toHaveBeenCalledWith(
      "session-1-title",
      expect.objectContaining({
        args: expect.objectContaining({
          enhancedNote: "# Summary\n\n- Point",
        }),
      }),
    );
    expect(mocks.composeGeneratedSummary).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Generated title" }),
    );
    expect(mocks.persistGeneratedTitle).toHaveBeenCalledWith({
      text: "Generated title",
      args: { sessionId: "session-1" },
    });
  });

  it("regenerates the title instead of reusing an earlier finished title", async () => {
    const startTask = vi.fn().mockImplementation(async (_taskId, config) => {
      config.onComplete?.("New title");
    });

    await enhanceSuccess.onSuccess?.(
      createParams({
        startTask,
        getTaskState: vi.fn().mockReturnValue({
          taskType: "title",
          status: "success",
          streamedText: "Old title",
          abortController: null,
        }),
      }),
    );

    expect(startTask).toHaveBeenCalledWith(
      "session-1-title",
      expect.objectContaining({ taskType: "title" }),
    );
    expect(mocks.persistGeneratedTitle).toHaveBeenCalledWith({
      text: "New title",
      args: { sessionId: "session-1" },
    });
  });

  it("waits for an in-flight title instead of keeping its partial text", async () => {
    vi.useFakeTimers();
    let titleTask: Record<string, unknown> = {
      taskType: "title",
      status: "generating",
      streamedText: "Rachat de",
      abortController: new AbortController(),
    };
    const startTask = vi.fn();
    const run = enhanceSuccess.onSuccess?.(
      createParams({
        startTask,
        getTaskState: vi.fn(() => titleTask) as any,
      }),
    );

    await vi.advanceTimersByTimeAsync(1_000);
    titleTask = {
      taskType: "title",
      status: "success",
      streamedText: "Rachat de Dreamer par Meta",
      abortController: null,
    };
    await vi.advanceTimersByTimeAsync(1_000);
    await run;

    expect(startTask).not.toHaveBeenCalled();
    expect(mocks.persistGeneratedTitle).toHaveBeenCalledWith({
      text: "Rachat de Dreamer par Meta",
      args: { sessionId: "session-1" },
    });
  });

  it("starts its own title when the in-flight one ends without a title", async () => {
    vi.useFakeTimers();
    let titleTask: Record<string, unknown> = {
      taskType: "title",
      status: "generating",
      streamedText: "",
      abortController: new AbortController(),
    };
    const startTask = vi.fn().mockImplementation(async (_taskId, config) => {
      config.onComplete?.("Podcast sur les mythes tech");
    });
    const run = enhanceSuccess.onSuccess?.(
      createParams({
        startTask,
        getTaskState: vi.fn(() => titleTask) as any,
      }),
    );

    await vi.advanceTimersByTimeAsync(500);
    titleTask = { ...titleTask, status: "error", abortController: null };
    await vi.advanceTimersByTimeAsync(500);
    await run;

    expect(startTask).toHaveBeenCalledOnce();
    expect(mocks.persistGeneratedTitle).toHaveBeenCalledWith({
      text: "Podcast sur les mythes tech",
      args: { sessionId: "session-1" },
    });
  });

  it("still saves the summary and names the cause when no title comes back", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new Error("AI generation took too long.");
    const startTask = vi.fn().mockResolvedValue(undefined);

    await enhanceSuccess.onSuccess?.(
      createParams({
        startTask,
        getTaskState: vi.fn().mockReturnValueOnce(undefined).mockReturnValue({
          taskType: "title",
          status: "error",
          streamedText: "",
          error: failure,
          abortController: null,
        }),
      }),
    );

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledOnce();
    expect(mocks.persistGeneratedTitle).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^\[enhancer:title-failed\] /),
      failure,
    );
    warn.mockRestore();
  });

  it("uses an existing title without starting title generation", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      createSnapshot("Existing title"),
    );
    const params = createParams();

    await enhanceSuccess.onSuccess?.(params);

    expect(params.startTask).not.toHaveBeenCalled();
    expect(mocks.persistGeneratedTitle).not.toHaveBeenCalled();
    expect(mocks.composeGeneratedSummary).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Existing title" }),
    );
  });

  it("does not claim success when the guarded SQLite write fails", async () => {
    mocks.persistGeneratedEnhancedNote.mockRejectedValueOnce(
      new Error("stale summary"),
    );

    await expect(
      enhanceSuccess.onSuccess?.(
        createParams({
          getTaskState: vi.fn().mockReturnValue({
            taskType: "title",
            status: "error",
            streamedText: "",
            abortController: null,
          }),
        }),
      ),
    ).rejects.toThrow("stale summary");
    expect(mocks.persistGeneratedTitle).not.toHaveBeenCalled();
  });

  it("retries a transient database lock while saving generated content", async () => {
    vi.useFakeTimers();
    mocks.persistGeneratedEnhancedNote
      .mockRejectedValueOnce(new Error("database is locked"))
      .mockResolvedValueOnce(undefined);

    const persist = enhanceSuccess.onSuccess?.(createParams());
    await vi.advanceTimersByTimeAsync(100);
    await persist;

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledTimes(2);
  });

  it("does not retry persistence after cancellation during a database lock", async () => {
    vi.useFakeTimers();
    const abortController = new AbortController();
    mocks.persistGeneratedEnhancedNote.mockImplementationOnce(async () => {
      abortController.abort();
      throw new Error("database is locked");
    });

    const persist = enhanceSuccess.onSuccess?.(
      createParams({ signal: abortController.signal }),
    );
    await vi.advanceTimersByTimeAsync(100);
    await persist;

    expect(mocks.persistGeneratedEnhancedNote).toHaveBeenCalledOnce();
  });

  it("does not save after cancellation during title generation", async () => {
    const abortController = new AbortController();
    const onPersisted = vi.fn();
    const startTask = vi.fn().mockImplementation(async (_taskId, config) => {
      abortController.abort();
      config.onComplete?.("Generated title");
    });

    await runEnhanceSuccess({
      ...createParams({ signal: abortController.signal, startTask }),
      onPersisted,
    });

    expect(mocks.persistGeneratedEnhancedNote).not.toHaveBeenCalled();
    expect(onPersisted).not.toHaveBeenCalled();
  });

  it("rejects persistence when the target summary disappeared", async () => {
    const snapshot = createSnapshot("Existing title");
    snapshot.enhancedNotes = [];
    mocks.loadSessionContentSnapshot.mockResolvedValue(snapshot);

    await expect(enhanceSuccess.onSuccess?.(createParams())).rejects.toThrow(
      "Summary note-1 no longer exists",
    );
  });

  it("does not generate a title while a live title edit exists", async () => {
    useLiveTitle.getState().setTitle("session-1", "Draft title");
    const params = createParams();

    await enhanceSuccess.onSuccess?.(params);

    expect(params.startTask).not.toHaveBeenCalled();
    expect(mocks.persistGeneratedTitle).not.toHaveBeenCalled();
  });
});
