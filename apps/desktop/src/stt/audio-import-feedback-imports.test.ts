import { expect, it, vi } from "vitest";

// Les messages d'import sont chargés par le suivi des imports d'agent
// (recording-import). Depuis l'issue 896, ils tiraient en plus la liste des
// fournisseurs des Paramètres et ses icônes : plus d'une seconde de
// chargement de modules au premier import en attente après un rechargement
// (5 s et plus sur la CI, où les tests de reprise expiraient). Mêmes
// remplacements que ces tests pour les hooks de connexion.
vi.mock("~/settings/ai/stt/shared", () => {
  throw new Error("audio-import-feedback must not load the provider list");
});
vi.mock("./useSTTConnection", () => ({ useSTTConnection: () => ({}) }));
vi.mock("./usable-transcription", () => ({
  useUsableTranscription: () => ({}),
}));

it("loads the import messages without the settings provider cards", async () => {
  const feedback = await import("./audio-import-feedback");
  expect(
    feedback.describeAudioImportError(
      new Error("on-device transcription unavailable (disabled)"),
    ),
  ).toBe(
    "Transcription on this computer could not process the file: on-device transcription is disabled by your organization.",
  );
});
