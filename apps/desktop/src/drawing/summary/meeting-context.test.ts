import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  render: vi.fn(),
  settings: vi.fn(),
  language: vi.fn(),
  readsImages: vi.fn(),
}));
vi.mock("@syntheo/plugin-transcription", () => ({
  commands: { renderSessionTranscript: mocks.render },
}));
vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.snapshot,
}));
vi.mock("~/settings/queries", () => ({
  getStoredSettingValues: mocks.settings,
}));
vi.mock("~/services/enhancer/summary-language", () => ({
  resolveSummaryLanguage: mocks.language,
}));
vi.mock("~/ai/model-reads-images", () => ({
  modelReadsImages: mocks.readsImages,
}));

import { loadMeetingContext } from "./meeting-context";

// Spec § 12.3 (issue 971) : « Régénérer » reçoit la langue de la synthèse
// et sait si le modèle lit les images, comme la passe lancée avec elle.
beforeEach(() => {
  vi.clearAllMocks();
  mocks.snapshot.mockResolvedValue({
    rawMarkdown: "Pilote",
    ownerUserId: "u",
    transcripts: [{ started_at: 1000 }],
  });
  mocks.render.mockResolvedValue({
    status: "ok",
    data: {
      segments: [{ speaker_label: "Léa", text: "Bonjour à tous", start_ms: 0 }],
    },
  });
  mocks.settings.mockResolvedValue({ values: { ai_language: "fr" } });
  mocks.language.mockResolvedValue("fr");
  mocks.readsImages.mockResolvedValue(true);
});

describe("contexte de la réunion pour une nouvelle passe", () => {
  it("donne la langue de la synthèse et la lecture des images", async () => {
    const meeting = await loadMeetingContext("s");
    expect(meeting).toMatchObject({ language: "fr", readsImages: true });
    expect(mocks.language).toHaveBeenCalledWith({ ai_language: "fr" }, [
      "Bonjour à tous",
    ]);
  });

  it("reste utilisable si les réglages sont illisibles", async () => {
    mocks.settings.mockRejectedValue(new Error("verrou"));
    const meeting = await loadMeetingContext("s");
    expect(meeting.note).toBe("Pilote");
    expect(meeting.language).toBeUndefined();
    expect(meeting.readsImages).toBe(false);
  });
});
