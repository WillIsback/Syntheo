import type { LanguageModel } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { json2md } from "@syntheo/editor/markdown";

import { runEnhanceSuccess } from "./enhance-success";
import { enhanceTransform } from "./enhance-transform";
import { enhanceWorkflow } from "./enhance-workflow";

import { MAX_IMAGE_BYTES } from "~/ai/image-budget";
import { useLiveTitle } from "~/store/zustand/live-title";

// Issue 804, de bout en bout : une image de la note que la synthèse ne
// replace pas (repère absent, image écartée par le plafond ou le budget,
// modèle qui ne lit pas les images) est ajoutée à la fin de la synthèse,
// désignée par sa pièce jointe. Collecte, requête et enregistrement sont les
// vrais ; seuls le stockage, le rendu Rust et l'appel réseau sont simulés.

const mocks = vi.hoisted(() => ({
  attachmentList: vi.fn(),
  attachmentRead: vi.fn(),
  loadSessionContentSnapshot: vi.fn(),
  render: vi.fn(),
  streamText: vi.fn(),
  persistGeneratedEnhancedNote: vi.fn(),
  prepareGeneratedSummary: vi.fn(),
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
    prepareGeneratedSummary: mocks.prepareGeneratedSummary,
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

const PNG_BYTES = [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4];
// Au-delà du budget d'une image, sans recompression possible sous jsdom.
const LARGE_PNG_BYTES = [
  ...PNG_BYTES,
  ...new Array<number>(MAX_IMAGE_BYTES + 1024).fill(7),
];

type Node = { type: string; content?: Node[]; [key: string]: unknown };

const text = (value: string): Node => ({
  type: "paragraph",
  content: [{ type: "text", text: value }],
});
const imageNode = (attachmentId: string): Node => ({
  type: "paragraph",
  content: [{ type: "image", attrs: { attachmentId } }],
});
const doc = (...content: Node[]) => ({ type: "doc", content });
const image = (attachmentId: string) => ({
  type: "image",
  attrs: { attachmentId },
});

function snapshot(note: object, memo = "") {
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
    rawContent: JSON.stringify(note),
    rawContentFormat: "json",
    rawMarkdown: json2md(note as Parameters<typeof json2md>[0]),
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

function listAttachments(ids: string[]) {
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: ids.map((attachmentId) => ({
      attachmentId,
      path: `/vault/sessions/session-1/attachments/${attachmentId}`,
      extension: "png",
      modifiedAt: "",
    })),
  });
}

const READS_IMAGES = "{}";
const READS_NO_IMAGES = JSON.stringify({
  "http://gpu.exemple.fr:8000/v1|gpt-4o": { choice: "no" },
});

async function transform(imageInput = READS_IMAGES) {
  return enhanceTransform.transformArgs(
    { sessionId: "session-1", enhancedNoteId: "note-1" },
    {
      ai_language: "fr",
      current_llm_provider: "custom",
      current_llm_model: "gpt-4o",
      llm_image_input: imageInput,
    },
  );
}

type Args = Awaited<ReturnType<typeof transform>>;

async function request(args: Args) {
  for await (const _ of enhanceWorkflow.executeWorkflow!({
    model: { provider: "openai.chat" } as LanguageModel,
    args,
    onProgress: vi.fn(),
    signal: new AbortController().signal,
  })) {
    // la sortie du modèle n'importe pas ici
  }
}

async function succeed(args: Args, summary: string) {
  await runEnhanceSuccess({
    taskId: "note-1-enhance",
    text: summary,
    model: {} as LanguageModel,
    args: { sessionId: "session-1", enhancedNoteId: "note-1" },
    transformedArgs: args,
    signal: new AbortController().signal,
    startTask: vi.fn().mockResolvedValue(undefined),
    getTaskState: vi.fn().mockReturnValue(undefined),
  });
}

const persistedBody = () =>
  JSON.parse(
    mocks.persistGeneratedEnhancedNote.mock.calls[0][0].note.nextContent,
  ) as { content: Node[] };
const persistedImages = () =>
  persistedBody().content.filter((node) => node.type === "image");

beforeEach(() => {
  vi.clearAllMocks();
  useLiveTitle.setState({ titles: {} });
  mocks.attachmentRead.mockResolvedValue({ status: "ok", data: PNG_BYTES });
  mocks.render.mockResolvedValue({ status: "ok", data: "Prompt" });
  mocks.persistGeneratedEnhancedNote.mockResolvedValue(undefined);
  mocks.prepareGeneratedSummary.mockImplementation(
    async ({ text }: { text: string }) => ({
      status: "ok",
      data: text.trim() ? { text, tag_names: [], text_with_tags: text } : null,
    }),
  );
  mocks.streamText.mockImplementation(() => ({
    stream: (async function* () {
      yield { type: "text-delta", id: "1", text: "Synthèse." };
    })(),
  }));
});

describe("images the summary does not place", () => {
  // Le plafond de 10 garde un échantillon réparti sur la note : sur onze
  // images, c'est la sixième qui reste hors de la requête.
  it("adds at the end the image left out by the cap of ten", async () => {
    const ids = Array.from(
      { length: 11 },
      (_, index) => `img-${String(index + 1).padStart(2, "0")}.png`,
    );
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(doc(text("Captures :"), ...ids.map(imageNode))),
    );
    listAttachments(ids);

    const args = await transform();
    expect(args.imageContext).toHaveLength(10);
    expect(args.imageContext.map((entry) => entry.attachmentId)).not.toContain(
      "img-06.png",
    );

    const markers = Array.from(
      { length: 10 },
      (_, index) => `[Image ${index + 1}]`,
    ).join("\n\n");
    await succeed(args, `# Captures\n\n${markers}`);

    expect(persistedImages()).toEqual([
      ...ids.filter((id) => id !== "img-06.png").map(image),
      image("img-06.png"),
    ]);
  });

  it("adds the note images at the end when the model reads no images", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(
        doc(
          text("Plan :"),
          imageNode("plan-alpha.png"),
          text("Variante :"),
          imageNode("plan-beta.png"),
        ),
      ),
    );
    listAttachments(["plan-alpha.png", "plan-beta.png"]);

    const args = await transform(READS_NO_IMAGES);
    await request(args);

    // Rien ne part au fournisseur : ni octets, ni identifiant.
    expect(args.imageContext).toEqual([]);
    expect(mocks.attachmentRead).not.toHaveBeenCalled();
    expect(args.postMeetingMemo).toBe(
      "Plan :\n\n[Image]\n\nVariante :\n\n[Image]",
    );
    // Toute la requête (instructions, prompt, messages) et le rendu.
    const sent = JSON.stringify([
      mocks.render.mock.calls,
      mocks.streamText.mock.calls[0][0],
    ]);
    expect(sent).toContain("Prompt");
    expect(sent).not.toContain("plan-alpha");
    expect(sent).not.toContain("plan-beta");

    await succeed(args, "# Plan\n\nRetenu.");

    expect(persistedBody().content.slice(-2)).toEqual([
      image("plan-alpha.png"),
      image("plan-beta.png"),
    ]);
  });

  // Réglage sur Oui : les octets partent, jamais l'identifiant (le nom du
  // fichier), ni dans les instructions, ni ailleurs dans la requête.
  it("sends no attachment identifier when the model reads images", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(doc(text("Plan :"), imageNode("plan-alpha.png"))),
    );
    listAttachments(["plan-alpha.png"]);

    const args = await transform();
    await request(args);

    expect(args.imageContext.map((entry) => entry.attachmentId)).toEqual([
      "plan-alpha.png",
    ]);
    const sent = JSON.stringify([
      mocks.render.mock.calls,
      mocks.streamText.mock.calls[0][0],
    ]);
    expect(sent).toContain("[Image 1]");
    expect(sent).not.toContain("plan-alpha");
  });

  // Ajouts en fin dans l'ordre de la note, qu'une image ait été envoyée ou
  // écartée : la grande image écartée, première dans la note, précède
  // l'image envoyée que le modèle n'a pas citée.
  it("adds the images left out and those not cited in note order", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(
        doc(
          imageNode("grande.png"),
          imageNode("oubliee.png"),
          imageNode("citee.png"),
        ),
      ),
    );
    listAttachments(["grande.png", "oubliee.png", "citee.png"]);
    mocks.attachmentRead.mockImplementation(async (_session, id: string) => ({
      status: "ok",
      data: id === "grande.png" ? LARGE_PNG_BYTES : PNG_BYTES,
    }));

    const args = await transform();
    expect(args.imageContext.map((entry) => entry.attachmentId)).toEqual([
      "oubliee.png",
      "citee.png",
    ]);

    await succeed(args, "# Revue\n\nIntro\n\n[Image 2]\n\nSuite");

    expect(persistedBody().content).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Revue" }],
      },
      text("Intro"),
      image("citee.png"),
      text("Suite"),
      image("grande.png"),
      image("oubliee.png"),
    ]);
  });

  it("adds once an image found in both the transcript memo and the note", async () => {
    const note = doc(text("Schéma :"), imageNode("schema-1.png"));
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(note, JSON.stringify(note)),
    );
    listAttachments(["schema-1.png"]);

    const sentArgs = await transform();
    await succeed(sentArgs, "# Revue\n\nValidé.");
    expect(persistedImages()).toEqual([image("schema-1.png")]);

    mocks.persistGeneratedEnhancedNote.mockClear();
    const unsentArgs = await transform(READS_NO_IMAGES);
    await succeed(unsentArgs, "# Revue\n\nValidé.");
    expect(persistedImages()).toEqual([image("schema-1.png")]);
  });

  // Une image du seul mémo du transcript, que le modèle ne lit pas, n'est
  // pas une image de la note : rien n'est ajouté.
  it("does not add an image found only in the transcript memo when it was not sent", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(
        doc(text("Notes")),
        JSON.stringify(doc(imageNode("ancienne.png"))),
      ),
    );
    listAttachments(["ancienne.png"]);

    const args = await transform(READS_NO_IMAGES);
    await succeed(args, "# Revue\n\nValidé.");

    expect(persistedImages()).toEqual([]);
  });

  it("never adds an image of the note that is not a known attachment", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(
        doc(
          imageNode("inconnue.png"),
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: { src: "data:image/png;base64,iVBORw0KGgo=" },
              },
            ],
          },
          imageNode("connue.png"),
        ),
      ),
    );
    listAttachments(["connue.png"]);

    const args = await transform(READS_NO_IMAGES);
    await succeed(args, "Synthèse.");

    expect(persistedImages()).toEqual([image("connue.png")]);
  });

  it("adds nothing when the attachment list cannot be read", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(doc(imageNode("plan-alpha.png"))),
    );
    mocks.attachmentList.mockResolvedValue({ status: "error", error: "io" });

    const args = await transform(READS_NO_IMAGES);
    await succeed(args, "Synthèse.");

    expect(persistedImages()).toEqual([]);
  });

  it("adds nothing to an empty or failed summary", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot(doc(imageNode("plan-alpha.png"))),
    );
    listAttachments(["plan-alpha.png"]);
    const args = await transform();

    await succeed(args, "   ");
    expect(mocks.persistGeneratedEnhancedNote).not.toHaveBeenCalled();

    mocks.prepareGeneratedSummary.mockResolvedValueOnce({
      status: "error",
      error: "échec",
    });
    await expect(succeed(args, "Synthèse.")).rejects.toThrow("échec");
    expect(mocks.persistGeneratedEnhancedNote).not.toHaveBeenCalled();
  });
});
