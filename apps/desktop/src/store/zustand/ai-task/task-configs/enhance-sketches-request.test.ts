import type { LanguageModel } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { json2md } from "@syntheo/editor/markdown";

import { enhanceTransform } from "./enhance-transform";
import { enhanceWorkflow } from "./enhance-workflow";

import { sketch } from "~/drawing/describe/bench/sketch-builder";
import { loadMeetingContext } from "~/drawing/summary/meeting-context";

// Issue 757, de bout en bout : un croquis de la note part avec la description
// en texte de sa scène après son repère, pour un modèle avec ou sans vision.
// Seuls le stockage, le rendu Rust des prompts et le réseau sont simulés.

const mocks = vi.hoisted(() => ({
  attachmentList: vi.fn(),
  attachmentRead: vi.fn(),
  loadSessionContentSnapshot: vi.fn(),
  render: vi.fn(),
  streamText: vi.fn(),
  cleanUpSketch: vi.fn(),
}));

// La passe de mise au propre est interceptée : sa requête est lue ici.
vi.mock("~/drawing/describe/pass", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/drawing/describe/pass")>()),
  cleanUpSketch: mocks.cleanUpSketch,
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

vi.mock("~/settings/queries", () => ({
  getStoredSettingValues: vi.fn().mockRejectedValue(new Error("hors test")),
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
  },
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
      content: [{ type: "text", text: "Architecture proposée :" }],
    },
    {
      type: "image",
      attrs: {
        attachmentId: "dessin-1.png",
        drawingSceneId: "dessin-1.scene.json",
        editorWidth: 100,
      },
    },
  ],
};

const SCENE = sketch(680, 300)
  .box("r1", ["Postes testeurs"], 30, 60)
  .box("r2", ["Serveur interne"], 340, 60)
  .arrow("r1", "r2", "audio + notes")
  .done();

const PNG_BYTES = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4];

function file(id: string) {
  return {
    attachmentId: id,
    path: `/vault/sessions/session-1/attachments/${id}`,
    extension: id.split(".").pop(),
    modifiedAt: "",
  };
}

let sceneBytes: number[];

beforeEach(() => {
  vi.clearAllMocks();
  sceneBytes = [...new TextEncoder().encode(JSON.stringify(SCENE))];
  mocks.loadSessionContentSnapshot.mockResolvedValue({
    sessionId: "session-1",
    ownerUserId: "user-1",
    title: "Revue d'architecture",
    createdAt: "2026-11-20T09:00:00.000Z",
    event: null,
    sourceApps: [],
    eventId: null,
    rawNoteId: "session-1",
    rawTemplateId: "",
    rawUpdatedAt: "",
    rawHeadingsUpdatedAt: "",
    rawAppliedTemplate: null,
    rawContent: JSON.stringify(NOTE),
    rawContentFormat: "json",
    rawMarkdown: json2md(NOTE),
    enhancedNotes: [],
    transcripts: [],
    participants: [],
  });
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: [file("dessin-1.png"), file("dessin-1.scene.json")],
  });
  mocks.attachmentRead.mockImplementation(async (_: string, id: string) => ({
    status: "ok",
    data: id.endsWith(".scene.json") ? sceneBytes : PNG_BYTES,
  }));
  mocks.render.mockResolvedValue({ status: "ok", data: "Prompt" });
  mocks.cleanUpSketch.mockReturnValue(new Promise(() => {}));
  mocks.streamText.mockImplementation(() => ({
    stream: (async function* () {
      yield { type: "text-delta", id: "1", text: "Synthèse." };
    })(),
  }));
});

async function generate(model: string) {
  const args = await enhanceTransform.transformArgs(
    { sessionId: "session-1", enhancedNoteId: "note-1" },
    {
      ai_language: "fr",
      current_llm_provider: "custom",
      current_llm_model: model,
      llm_image_input: "{}",
    },
  );
  for await (const _ of enhanceWorkflow.executeWorkflow!({
    model: { provider: "openai.chat" } as LanguageModel,
    args,
    onProgress: vi.fn(),
    signal: new AbortController().signal,
  })) {
    // la sortie du modèle n'importe pas ici
  }
  const request = mocks.streamText.mock.calls[0][0];
  const text: string = request.messages
    ? request.messages[0].content[0].text
    : request.prompt;
  return { args, request, text };
}

it("joins the sketch description to its marker for a vision model", async () => {
  const { args, request, text } = await generate("gpt-4o");

  expect(args.postMeetingMemo).toContain(
    "[Image 1] (croquis de l'utilisateur ; éléments dessinés :\n- ",
  );
  expect(args.postMeetingMemo).toContain("« Postes testeurs »");
  expect(args.postMeetingMemo).toContain("« audio + notes »");
  // Le PNG part comme toute image ; la scène, jamais.
  const files = request.messages[0].content.filter(
    (part: { type: string }) => part.type === "file",
  );
  expect(files).toHaveLength(1);
  expect(JSON.stringify(request)).not.toContain("scene.json");
  expect(text).toContain("Some images are user sketches");
  expect(args.sketches?.map((s) => s.attachmentId)).toEqual(["dessin-1.png"]);
});

it("keeps the sketch words for a model without vision", async () => {
  const { args, request, text } = await generate("gpt-3.5-turbo");

  expect(request.messages).toBeUndefined();
  expect(args.postMeetingMemo).toContain(
    "[Image] (croquis de l'utilisateur ; éléments dessinés :",
  );
  expect(args.postMeetingMemo).toContain("« Serveur interne »");
  // Sans repère numéroté, la consigne des croquis n'a pas d'objet.
  expect(text).not.toContain("Some images are user sketches");
  expect(args.sketches?.map((s) => s.attachmentId)).toEqual(["dessin-1.png"]);
});

it("treats a drawing with an unreadable scene as a plain image", async () => {
  sceneBytes = [...new TextEncoder().encode("{ illisible")];

  const { args, text } = await generate("gpt-4o");

  expect(args.postMeetingMemo).toContain("[Image 1]");
  expect(args.postMeetingMemo).not.toContain("croquis de l'utilisateur");
  expect(text).not.toContain("Some images are user sketches");
  expect(args.sketches).toEqual([]);
});

// Issue 987 (b) : « Régénérer » envoie la note comme l'import, croquis
// décrit après son repère, jamais le Markdown brut de l'image.
it("gives « Regenerate » the same note as the import", async () => {
  const { args } = await generate("gpt-3.5-turbo");
  const meeting = await loadMeetingContext("session-1");
  expect(meeting.note).toBe(args.postMeetingMemo);
  expect(meeting.note).not.toContain("char-editor-width");
});

// QA 0.10.0-12 (point 5) : un croquis déjà dans la note à l'enregistrement
// est aussi dans le mémo du transcript (« Pre-Meeting Notes »). Il n'y est
// décrit qu'une fois ; dans la note, son repère renvoie au mémo.
async function snapshotWithMemo(memo: object, note: object = NOTE) {
  const current = await mocks.loadSessionContentSnapshot();
  mocks.loadSessionContentSnapshot.mockResolvedValue({
    ...current,
    rawContent: JSON.stringify(note),
    rawMarkdown: json2md(note as Parameters<typeof json2md>[0]),
    transcripts: [
      {
        id: "t-1",
        started_at: 0,
        ended_at: null,
        memo: JSON.stringify(memo),
        wordsJson: "[]",
        speakerHintsJson: "[]",
        words: [],
        speaker_hints: [],
      },
    ],
  });
}

const DESCRIBED = "(croquis de l'utilisateur ; éléments dessinés :";
const count = (text: string, part: string) => text.split(part).length - 1;

// Le mémo garde le croquis, la note y ajoute une décision : la note part
// aussi (issue 972), son repère renvoie au mémo.
const NOTE_WITH_DECISION = {
  ...NOTE,
  content: [
    ...NOTE.content,
    {
      type: "paragraph",
      content: [{ type: "text", text: "Décision : serveur interne." }],
    },
  ],
};

it("describes a sketch once when it is both in the memo and in the note", async () => {
  await snapshotWithMemo(NOTE, NOTE_WITH_DECISION);
  const { args } = await generate("gpt-3.5-turbo");

  expect(count(args.preMeetingMemo, DESCRIBED)).toBe(1);
  expect(args.postMeetingMemo).not.toContain(DESCRIBED);
  expect(args.postMeetingMemo).toContain(
    "[Image] (même croquis que dans les notes d'avant la réunion)",
  );
  expect(args.sketches?.map((s) => s.attachmentId)).toEqual(["dessin-1.png"]);
});

it("still describes a sketch added to the note after the recording began", async () => {
  await snapshotWithMemo({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Ordre du jour" }] },
    ],
  });
  const { args } = await generate("gpt-3.5-turbo");

  expect(args.preMeetingMemo).not.toContain(DESCRIBED);
  expect(count(args.postMeetingMemo, DESCRIBED)).toBe(1);
  expect(args.postMeetingMemo).toContain("« Postes testeurs »");
});

// Fusion de main (issue 972) : la note restée identique au mémo, croquis
// compris, ne part qu'une fois ; la mise au propre la reçoit quand même.
it("sends a note left identical to the memo only once, sketch included", async () => {
  await snapshotWithMemo(NOTE);
  const { args } = await generate("gpt-3.5-turbo");

  expect(count(args.preMeetingMemo, DESCRIBED)).toBe(1);
  expect(args.postMeetingMemo).toBe("");
  expect(mocks.cleanUpSketch).toHaveBeenCalledTimes(1);
  const note: string = mocks.cleanUpSketch.mock.calls[0]![0].note;
  expect(count(note, DESCRIBED)).toBe(1);
  expect(note).toContain("Architecture proposée");
});

// QA 0.10.0-16 (D2) : le repère « même croquis » ne vaut que dans la
// requête de synthèse, qui a la section des notes d'avant la réunion. La
// mise au propre est autonome : elle décrit le croquis, comme Régénérer.
it("gives the clean-up pass a note that describes the sketch", async () => {
  await snapshotWithMemo(NOTE);
  await generate("gpt-3.5-turbo");

  expect(mocks.cleanUpSketch).toHaveBeenCalledTimes(1);
  const note: string = mocks.cleanUpSketch.mock.calls[0]![0].note;
  expect(note).toContain(DESCRIBED);
  expect(note).toContain("« Postes testeurs »");
  expect(note).not.toContain("même croquis");
});

// QA 0.10.0-17 (point 5) : après « Modifier le croquis », la note porte le
// nouveau croquis et le mémo garde l'ancien. Un modèle qui ne lit pas les
// images ne reçoit pas l'ancien : la synthèse ne le contient pas, il n'a
// pas de mise au propre (deux requêtes pour une figure avant).
it("cleans up only the sketches the summary will show", async () => {
  const memo = {
    ...NOTE,
    content: [
      NOTE.content[0],
      {
        type: "image",
        attrs: {
          attachmentId: "dessin-0.png",
          drawingSceneId: "dessin-0.scene.json",
          editorWidth: 100,
        },
      },
    ],
  };
  await snapshotWithMemo(memo);
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: [
      "dessin-0.png",
      "dessin-0.scene.json",
      "dessin-1.png",
      "dessin-1.scene.json",
    ].map(file),
  });
  const { args } = await generate("gpt-3.5-turbo");

  expect(args.sketches?.map((s) => s.attachmentId)).toEqual(["dessin-1.png"]);
  expect(mocks.cleanUpSketch).toHaveBeenCalledTimes(1);
});

it("still cleans up both when a vision model receives both", async () => {
  const memo = {
    ...NOTE,
    content: [
      NOTE.content[0],
      {
        type: "image",
        attrs: {
          attachmentId: "dessin-0.png",
          drawingSceneId: "dessin-0.scene.json",
          editorWidth: 100,
        },
      },
    ],
  };
  await snapshotWithMemo(memo);
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: [
      "dessin-0.png",
      "dessin-0.scene.json",
      "dessin-1.png",
      "dessin-1.scene.json",
    ].map(file),
  });
  const { args } = await generate("gpt-4o");

  expect(args.sketches?.map((s) => s.attachmentId)).toEqual([
    "dessin-0.png",
    "dessin-1.png",
  ]);
  expect(mocks.cleanUpSketch).toHaveBeenCalledTimes(2);
});

// QA 0.10.0-19 (D4) : sans vision, le croquis seul est désigné par
// « [Image] » ; la synthèse le pose à ce repère s'il est unique.
describe("image désignée seule par « [Image] »", () => {
  it("est le croquis de la note, pour un modèle sans vision", async () => {
    const { args } = await generate("gpt-3.5-turbo");
    expect(args.soleUnnumberedId).toBe("dessin-1.png");
  });

  it("n'existe pas quand le modèle reçoit l'image numérotée", async () => {
    const { args } = await generate("gpt-4o");
    expect(args.soleUnnumberedId).toBeUndefined();
  });

  it("reste le même croquis quand le mémo et la note le citent", async () => {
    await snapshotWithMemo(NOTE);
    const { args } = await generate("gpt-3.5-turbo");
    expect(args.soleUnnumberedId).toBe("dessin-1.png");
  });

  it("n'existe pas avec deux croquis différents", async () => {
    await snapshotWithMemo({
      ...NOTE,
      content: [
        NOTE.content[0],
        {
          type: "image",
          attrs: {
            attachmentId: "dessin-0.png",
            drawingSceneId: "dessin-0.scene.json",
            editorWidth: 100,
          },
        },
      ],
    });
    mocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: [
        "dessin-0.png",
        "dessin-0.scene.json",
        "dessin-1.png",
        "dessin-1.scene.json",
      ].map(file),
    });
    const { args } = await generate("gpt-3.5-turbo");
    expect(args.soleUnnumberedId).toBeUndefined();
  });
});
