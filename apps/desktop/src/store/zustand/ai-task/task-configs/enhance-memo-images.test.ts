import type { LanguageModel } from "ai";
import { beforeEach, expect, it, vi } from "vitest";

import { json2md } from "@syntheo/editor/markdown";

import { runEnhanceSuccess } from "./enhance-success";
import { enhanceTransform } from "./enhance-transform";
import { enhanceWorkflow } from "./enhance-workflow";

import { useLiveTitle } from "~/store/zustand/live-title";

// Issue 804, de bout en bout : la même pièce jointe figure dans le mémo du
// transcript et dans la note (image collée avant le démarrage de la capture ;
// en transcription par lot et à l'import, le mémo vaut la note). Collecte,
// texte de la note, requête au modèle et enregistrement de la synthèse sont
// les vrais ; seuls le stockage, le rendu Rust et l'appel réseau sont simulés.

const mocks = vi.hoisted(() => ({
  attachmentList: vi.fn(),
  attachmentRead: vi.fn(),
  loadSessionContentSnapshot: vi.fn(),
  render: vi.fn(),
  streamText: vi.fn(),
  persistGeneratedEnhancedNote: vi.fn(),
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    attachmentList: mocks.attachmentList,
    attachmentRead: mocks.attachmentRead,
  },
}));

vi.mock("~/settings/providers", () => ({
  getStoredAiProvider: vi
    .fn()
    .mockResolvedValue({ base_url: "http://gpu.exemple.fr:8000/v1" }),
}));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("~/session/content-mutations", () => ({
  persistGeneratedEnhancedNote: mocks.persistGeneratedEnhancedNote,
}));

vi.mock("~/templates/queries", () => ({
  getTemplateById: vi.fn().mockResolvedValue(null),
}));

vi.mock("~/stt/meeting-chat-records", () => ({
  formatMeetingChatContext: () => "",
  loadMeetingChatRecords: vi.fn().mockResolvedValue([]),
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    renderSessionTranscript: vi
      .fn()
      .mockResolvedValue({ status: "ok", data: null }),
  },
}));

vi.mock("@syntheo/plugin-template", () => ({
  commands: {
    dominantLanguage: vi.fn().mockResolvedValue({ status: "ok", data: null }),
    summaryLengthPolicy: vi.fn().mockResolvedValue({
      status: "ok",
      data: {
        transcript_characters: 0,
        guidance: { max_characters: 800, min_sections: 1, max_sections: 3 },
      },
    }),
    render: mocks.render,
    prepareGeneratedSummary: vi.fn(async ({ text }: { text: string }) => ({
      status: "ok",
      data: { text, tag_names: [], text_with_tags: text },
    })),
    composeGeneratedSummary: vi.fn(async ({ text }: { text: string }) => ({
      status: "ok",
      data: text,
    })),
  },
}));

vi.mock("@syntheo/plugin-local-api", () => ({
  commands: {
    dispatchEvent: vi.fn().mockResolvedValue({ status: "ok", data: 0 }),
  },
}));

vi.mock("~/mesure/beta", () => ({ recordSummaryEvent: vi.fn() }));
vi.mock("~/shared/completion-sound", () => ({ playCompletionSound: vi.fn() }));
vi.mock("~/shared/notification-policy", () => ({
  shouldShowNotification: vi.fn().mockResolvedValue(true),
}));
vi.mock("~/cloud-api/client", () => ({
  syncCloudApiSnapshotBestEffort: vi.fn(),
}));
vi.mock("./title-success", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./title-success")>()),
  persistGeneratedTitle: vi.fn().mockResolvedValue(true),
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: mocks.streamText,
}));

const NOTE = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Schéma collé avant la capture :" }],
    },
    {
      type: "paragraph",
      content: [{ type: "image", attrs: { attachmentId: "schema-1" } }],
    },
  ],
};

const PNG_BYTES = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4];

function snapshot(memo: string) {
  return {
    sessionId: "session-1",
    ownerUserId: "user-1",
    title: "Revue d'architecture",
    createdAt: "2026-11-20T09:00:00.000Z",
    sourceApps: [],
    rawNoteId: "session-1",
    rawTemplateId: "",
    rawUpdatedAt: "",
    rawHeadingsUpdatedAt: "",
    rawAppliedTemplate: null,
    rawContent: JSON.stringify(NOTE),
    rawContentFormat: "json",
    rawMarkdown: json2md(NOTE),
    enhancedNotes: [
      {
        id: "note-1",
        title: "",
        markdown: "",
        content: "",
        contentFormat: "markdown",
        templateId: "",
        position: 0,
      },
    ],
    transcripts: [
      {
        id: "transcript-1",
        started_at: 1,
        ended_at: 2,
        memo,
        wordsJson: "[]",
        speakerHintsJson: "[]",
        words: [],
        speaker_hints: [],
      },
    ],
    participants: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useLiveTitle.setState({ titles: {} });
  mocks.loadSessionContentSnapshot.mockResolvedValue(
    snapshot(JSON.stringify(NOTE)),
  );
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: [
      {
        attachmentId: "schema-1",
        path: "/vault/sessions/session-1/attachments/schema-1.png",
        extension: "png",
        modifiedAt: "",
      },
    ],
  });
  mocks.attachmentRead.mockResolvedValue({ status: "ok", data: PNG_BYTES });
  mocks.render.mockResolvedValue({ status: "ok", data: "Prompt" });
  mocks.persistGeneratedEnhancedNote.mockResolvedValue(undefined);
  mocks.streamText.mockImplementation(() => ({
    stream: (async function* () {
      yield { type: "text-delta", id: "1", text: "Synthèse." };
    })(),
  }));
});

async function transform() {
  return enhanceTransform.transformArgs(
    { sessionId: "session-1", enhancedNoteId: "note-1" },
    {
      ai_language: "fr",
      current_llm_provider: "custom",
      current_llm_model: "gpt-4o",
      llm_image_input: "{}",
    },
  );
}

it("numbers the note image also present in the transcript memo, through to the summary", async () => {
  const args = await transform();
  for await (const _ of enhanceWorkflow.executeWorkflow!({
    model: { provider: "openai.chat" } as LanguageModel,
    args,
    onProgress: vi.fn(),
    signal: new AbortController().signal,
  })) {
    // la sortie du modèle n'importe pas ici
  }

  // Texte de la note envoyé au modèle : le repère porte le rang de la pièce
  // jointe, qui n'est jointe qu'une fois.
  expect(args.postMeetingMemo).toBe(
    "Schéma collé avant la capture :\n\n[Image 1]",
  );
  const userRender = mocks.render.mock.calls
    .map(([input]) => input)
    .find((input) => input.enhanceUser)?.enhanceUser;
  expect(userRender.postMeetingMemo).toContain("[Image 1]");
  const files = mocks.streamText.mock.calls[0][0].messages[0].content.filter(
    (part: { type: string }) => part.type === "file",
  );
  expect(files).toHaveLength(1);
  expect(mocks.attachmentRead).toHaveBeenCalledTimes(1);

  // Le modèle recopie le repère : la synthèse reçoit l'image.
  await runEnhanceSuccess({
    taskId: "note-1-enhance",
    text: "# Architecture\n\n[Image 1]\n\nValidé.",
    model: {} as LanguageModel,
    args: { sessionId: "session-1", enhancedNoteId: "note-1" },
    transformedArgs: args,
    signal: new AbortController().signal,
    startTask: vi.fn().mockResolvedValue(undefined),
    getTaskState: vi.fn().mockReturnValue(undefined),
  });
  const body = JSON.parse(
    mocks.persistGeneratedEnhancedNote.mock.calls[0][0].note.nextContent,
  );
  expect(body.content).toContainEqual({
    type: "image",
    attrs: { attachmentId: "schema-1" },
  });
});

// Le mémo porte une autre image, retirée depuis de la note : son rang reste
// le sien, l'image de la note prend le suivant.
it("keeps distinct ranks when the memo holds another image", async () => {
  const memo = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "image", attrs: { attachmentId: "ancienne" } }],
      },
    ],
  };
  mocks.loadSessionContentSnapshot.mockResolvedValue(
    snapshot(JSON.stringify(memo)),
  );
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: ["ancienne", "schema-1"].map((attachmentId) => ({
      attachmentId,
      path: `/vault/sessions/session-1/attachments/${attachmentId}.png`,
      extension: "png",
      modifiedAt: "",
    })),
  });

  const args = await transform();

  expect(args.postMeetingMemo).toBe(
    "Schéma collé avant la capture :\n\n[Image 2]",
  );
  expect(args.imageContext.map((image) => image.attachmentId)).toEqual([
    "ancienne",
    "schema-1",
  ]);
});
