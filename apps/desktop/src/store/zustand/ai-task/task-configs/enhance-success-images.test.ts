import type { LanguageModel } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { md2json } from "@syntheo/editor/markdown";

import type { TaskConfig } from ".";
import { enhanceSuccess } from "./enhance-success";

import { useLiveTitle } from "~/store/zustand/live-title";

// Issue 804 : le repère « [Image N] » recopié par le modèle redevient
// l'image de la note, désignée par sa pièce jointe (nom de fichier). Même
// montage que enhance-success.test.ts, réduit à l'enregistrement du corps.

const mocks = vi.hoisted(() => ({
  loadSessionContentSnapshot: vi.fn(),
  persistGeneratedEnhancedNote: vi.fn().mockResolvedValue(undefined),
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
  commands: {
    dispatchEvent: vi.fn().mockResolvedValue({ status: "ok", data: 0 }),
  },
}));

vi.mock("~/mesure/beta", () => ({ recordSummaryEvent: vi.fn() }));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("~/shared/completion-sound", () => ({ playCompletionSound: vi.fn() }));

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
  persistGeneratedTitle: vi.fn().mockResolvedValue(true),
}));

type EnhanceSuccessParams = Parameters<
  NonNullable<TaskConfig<"enhance">["onSuccess"]>
>[0];

// Note brute non vide : le schéma y est cité en texte, l'image n'y est
// qu'un nœud, jamais le texte « [Image 1] ».
const RAW_NOTE = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Schéma validé" }],
    },
    {
      type: "paragraph",
      content: [{ type: "image", attrs: { attachmentId: "capture (1).png" } }],
    },
  ],
};

function createSnapshot() {
  return {
    sessionId: "session-1",
    ownerUserId: "user-1",
    title: "Revue d'architecture",
    createdAt: "2026-07-10T00:00:00.000Z",
    event: null,
    eventId: null,
    rawNoteId: "session-1",
    rawTemplateId: "",
    rawContent: JSON.stringify(RAW_NOTE),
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

function imageArgs(): EnhanceSuccessParams["transformedArgs"] {
  return {
    language: "fr",
    formatOverride: "",
    session: {
      title: "Revue d'architecture",
      startedAt: null,
      endedAt: null,
      event: null,
    },
    participants: [],
    template: null,
    preMeetingMemo: "",
    postMeetingMemo: "",
    transcripts: [],
    imageContext: [
      {
        base64: "aGVsbG8=",
        mimeType: "image/jpeg",
        filename: "capture (1).png",
        attachmentId: "capture (1).png",
      },
      { base64: "abc123", mimeType: "image/png" },
    ],
    lengthPolicy: null,
    dictionaryTerms: [],
  };
}

function createParams(text: string): EnhanceSuccessParams {
  return {
    taskId: "note-1-enhance",
    text,
    model: {} as LanguageModel,
    args: {
      sessionId: "session-1",
      enhancedNoteId: "note-1",
      templateId: undefined,
    },
    transformedArgs: imageArgs(),
    signal: new AbortController().signal,
    startTask: vi.fn().mockResolvedValue(undefined),
    getTaskState: vi.fn().mockReturnValue(undefined),
  };
}

const persisted = () => mocks.persistGeneratedEnhancedNote.mock.calls[0]?.[0];
const persistedBody = () => JSON.parse(persisted().note.nextContent);

const listOf = (text: string) => ({
  type: "bulletList",
  content: [
    {
      type: "listItem",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
  ],
});

describe("enhanceSuccess.onSuccess, image markers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLiveTitle.setState({ titles: {} });
    mocks.loadSessionContentSnapshot.mockResolvedValue(createSnapshot());
    mocks.persistGeneratedEnhancedNote.mockResolvedValue(undefined);
    mocks.prepareGeneratedSummary
      .mockReset()
      .mockImplementation(async ({ text }) => ({
        status: "ok",
        data: text.trim()
          ? { text, tag_names: [], text_with_tags: text }
          : null,
      }));
    mocks.composeGeneratedSummary
      .mockReset()
      .mockImplementation(async ({ text }) => ({ status: "ok", data: text }));
  });

  it("puts the attached image where the model kept its marker", async () => {
    await enhanceSuccess.onSuccess?.(
      createParams(
        "# Architecture\n\n- ⟦Schéma validé⟧.\n\n⟦[Image 1]⟧\n\n[Image 2]\n\n- Suite.",
      ),
    );

    expect(persistedBody().content).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Architecture" }],
      },
      listOf("Schéma validé."),
      { type: "image", attrs: { attachmentId: "capture (1).png" } },
      listOf("Suite."),
    ]);
    // Le passage appuyé par la note est gardé ; le repère balisé n'en est
    // pas un, la note brute ne contient pas ce texte.
    expect(persisted().notePassages).toEqual(["Schéma validé"]);
  });

  it("puts the attached image in place in a summary written with CRLF line ends", async () => {
    await enhanceSuccess.onSuccess?.(
      createParams("# Architecture\r\n\r\nIntro\r\n[Image 1]\r\nSuite"),
    );

    expect(persistedBody().content).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Architecture" }],
      },
      { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
      { type: "image", attrs: { attachmentId: "capture (1).png" } },
      { type: "paragraph", content: [{ type: "text", text: "Suite" }] },
    ]);
  });

  it("still drops an image address the model wrote", async () => {
    await enhanceSuccess.onSuccess?.(
      createParams(
        "# Notes\n\n![schéma](attachment://autre.png)\n\n![ext](https://exemple.fr/a.png)",
      ),
    );

    // Les adresses écrites par le modèle disparaissent, y compris celle
    // d'une autre pièce jointe (leur texte de remplacement reste) ; seule
    // image : la pièce jointe non citée, ajoutée en fin par son identifiant
    // (issue 804).
    expect(persistedBody()).toEqual({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "Notes" }],
        },
        { type: "paragraph", content: [{ type: "text", text: "schéma" }] },
        { type: "paragraph", content: [{ type: "text", text: "ext" }] },
        { type: "image", attrs: { attachmentId: "capture (1).png" } },
      ],
    });
  });

  // Issue 804 : sans repère replacé, le corps est celui d'avant, suivi de
  // l'image jointe ; l'image sans pièce jointe n'est jamais ajoutée.
  it("adds the attached image at the end when the model kept no marker", async () => {
    const text = "# Summary\n\n- Point\n\n[Image 1] au fil du texte.";
    await enhanceSuccess.onSuccess?.(createParams(text));

    const before = md2json(text, { stripRemoteImages: true });
    expect(persistedBody()).toEqual({
      ...before,
      content: [
        ...(before.content ?? []),
        { type: "image", attrs: { attachmentId: "capture (1).png" } },
      ],
    });
  });
});
