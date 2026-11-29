import { beforeEach, describe, expect, it, vi } from "vitest";

import { noteImageAttachmentIds } from "./enhance-note-image-ids";

// Issue 804 : règles de la liste des images que la synthèse doit contenir,
// sans le reste du parcours (collecte, requête, enregistrement).

const mocks = vi.hoisted(() => ({ attachmentList: vi.fn() }));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: { attachmentList: mocks.attachmentList },
}));

function listAttachments(entries: [string, string][]) {
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: entries.map(([attachmentId, extension]) => ({
      attachmentId,
      path: `/vault/sessions/session-1/attachments/${attachmentId}`,
      extension,
      modifiedAt: "",
    })),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("noteImageAttachmentIds", () => {
  // Une pièce jointe de la note qui n'est pas une image (extension) n'est
  // jamais ajoutée, même connue de la session.
  it("keeps an unsent note attachment only when its extension is an image", async () => {
    listAttachments([
      ["compte-rendu.pdf", "pdf"],
      ["schema.png", "png"],
    ]);

    await expect(
      noteImageAttachmentIds(
        "session-1",
        [],
        [{ attachmentId: "compte-rendu.pdf" }, { attachmentId: "schema.png" }],
        [],
      ),
    ).resolves.toEqual(["schema.png"]);
  });

  // Liste relue après l'envoi : une image envoyée qui n'y figure plus reste,
  // après celles de la note.
  it("keeps a sent image that the attachment list no longer holds", async () => {
    listAttachments([["plan-beta.png", "png"]]);

    await expect(
      noteImageAttachmentIds(
        "session-1",
        [],
        [{ attachmentId: "plan-alpha.png" }, { attachmentId: "plan-beta.png" }],
        ["plan-alpha.png"],
      ),
    ).resolves.toEqual(["plan-beta.png", "plan-alpha.png"]);
  });

  // Réglage sur Oui, une image de la note non envoyée (plafond, budget) et
  // une liste illisible : seules les images envoyées restent.
  it("keeps only the sent images when the attachment list cannot be read", async () => {
    mocks.attachmentList.mockResolvedValue({ status: "error", error: "io" });

    await expect(
      noteImageAttachmentIds(
        "session-1",
        [],
        [{ attachmentId: "envoyee.png" }, { attachmentId: "ecartee.png" }],
        ["envoyee.png"],
      ),
    ).resolves.toEqual(["envoyee.png"]);
    expect(mocks.attachmentList).toHaveBeenCalledTimes(1);
  });

  // Une référence par nom de fichier, sans identifiant, dont l'image est
  // partie sous ce nom : tout a été envoyé, la liste n'est pas relue.
  it("does not read the attachment list when a filename reference was sent", async () => {
    await expect(
      noteImageAttachmentIds(
        "session-1",
        [],
        [{ filename: "capture.png" }],
        ["capture.png"],
      ),
    ).resolves.toEqual(["capture.png"]);
    expect(mocks.attachmentList).not.toHaveBeenCalled();
  });
});
