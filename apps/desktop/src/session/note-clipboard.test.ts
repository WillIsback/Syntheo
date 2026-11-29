import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readImageAttachment } from "./attachment-images";
import {
  copyNoteToClipboard,
  MAX_CLIPBOARD_IMAGE_BYTES,
  noteClipboardText,
  readClipboardImages,
} from "./note-clipboard";

import { MAX_IMAGE_COUNT } from "~/ai/image-budget";

const mocks = vi.hoisted(() => ({
  attachmentList: vi.fn(),
  attachmentRead: vi.fn(),
  pluginWriteText: vi.fn(),
  pluginWriteHtml: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    attachmentList: mocks.attachmentList,
    attachmentRead: mocks.attachmentRead,
  },
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: mocks.pluginWriteText,
  writeHtml: mocks.pluginWriteHtml,
}));
vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
// Le vrai lecteur par défaut ; les tests de plafond simulent l'encodage
// (base64 factice de la taille voulue) au lieu d'encoder des Mo d'octets.
vi.mock("./attachment-images", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./attachment-images")>();
  return { readImageAttachment: vi.fn(actual.readImageAttachment) };
});

class FakeClipboardItem {
  constructor(readonly items: Record<string, Promise<Blob>>) {}
}

const clipboard = { write: vi.fn(), writeText: vi.fn() };
const MESSAGES = { success: "Copié", error: "Échec" };

const attachment = (attachmentId: string, extension: string) => ({
  attachmentId,
  extension,
  path: `/data/session-1/attachments/${attachmentId}`,
  modifiedAt: "2026-11-29T10:00:00Z",
});

const NOTE = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Décisions" }],
    },
    { type: "paragraph", content: [{ type: "text", text: "Avant l'image." }] },
    { type: "image", attrs: { attachmentId: "capture.png", alt: "Capture" } },
    { type: "image", attrs: { attachmentId: "dessin.svg", alt: "Dessin" } },
    {
      type: "image",
      attrs: { src: "https://example.org/x.png", alt: "Distante" },
    },
  ],
});

const CONSOLE_LEVELS = ["debug", "log", "info", "warn", "error"] as const;

async function written(type: string): Promise<string> {
  const [[items]] = clipboard.write.mock.calls as [[FakeClipboardItem[]]];
  return (await items[0].items[type]).text();
}

beforeEach(() => {
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  vi.stubGlobal("navigator", { clipboard });
  clipboard.write.mockResolvedValue(undefined);
  clipboard.writeText.mockResolvedValue(undefined);
  mocks.pluginWriteText.mockResolvedValue(undefined);
  mocks.pluginWriteHtml.mockResolvedValue(undefined);
  for (const level of CONSOLE_LEVELS) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: [attachment("capture.png", "png"), attachment("dessin.svg", "svg")],
  });
  mocks.attachmentRead.mockResolvedValue({ status: "ok", data: [1, 2, 3] });
});

afterEach(() => {
  // Rend le vrai lecteur après une simulation.
  vi.mocked(readImageAttachment).mockReset();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const EXPECTED_HTML =
  "<h2>Décisions</h2><p>Avant l&#39;image.</p>" +
  '<p><img alt="Capture" src="data:image/png;base64,AQID"></p>' +
  "<p>Dessin</p><p>Distante</p>";

/** Tous les appels à la console, quel que soit leur préfixe ou leur niveau. */
function copyLogLines(): unknown[][] {
  return CONSOLE_LEVELS.flatMap(
    (level) => vi.mocked(console[level]).mock.calls,
  );
}

describe("copyNoteToClipboard", () => {
  // WebKitGTK refuse l'écriture une fois l'activation du clic expirée : elle
  // doit partir avant tout `await`, la lecture des images restant dans la
  // promesse du HTML (essai du 2026-11-29).
  it("writes the clipboard item synchronously, before any await", () => {
    void copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );

    expect(clipboard.write).toHaveBeenCalledTimes(1);
    const [[items]] = clipboard.write.mock.calls as [[FakeClipboardItem[]]];
    expect(Object.keys(items[0].items).sort()).toEqual([
      "text/html",
      "text/plain",
    ]);
    expect(items[0].items["text/html"]).toBeInstanceOf(Promise);
    expect(items[0].items["text/plain"]).toBeInstanceOf(Promise);
    // Rien n'est encore lu du disque au moment de l'écriture.
    expect(mocks.attachmentRead).not.toHaveBeenCalled();
  });

  it("copies the portable Markdown as plain text and an address-free HTML", async () => {
    await expect(
      copyNoteToClipboard({ content: NOTE, sessionId: "session-1" }, MESSAGES),
    ).resolves.toBe(true);

    // Littéral : l'image jointe reste en `attachment://`, sans chemin local.
    const plain = await written("text/plain");
    expect(plain).toBe(
      "## Décisions\n\nAvant l'image.\n\n" +
        '![Capture](attachment://capture.png "char-editor-width=80")\n\n' +
        '![Dessin](attachment://dessin.svg "char-editor-width=80")\n\n' +
        '![Distante](https://example.org/x.png "char-editor-width=80")',
    );
    expect(plain).not.toContain("/data/");
    expect(await written("text/html")).toBe(EXPECTED_HTML);
    // Format hors liste blanche : jamais lu.
    expect(mocks.attachmentRead).toHaveBeenCalledTimes(1);
    expect(mocks.attachmentRead).toHaveBeenCalledWith(
      "session-1",
      "capture.png",
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Copié");
  });

  it("keeps the alt text of images beyond the size limits", async () => {
    // Plus de 8 Mo pour une image : refusée par le lecteur de la synthèse.
    mocks.attachmentRead.mockResolvedValueOnce({
      status: "ok",
      data: { length: 8 * 1024 * 1024 + 1 },
    });
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    const refused = await written("text/html");
    expect(refused).not.toContain("<img");
    expect(refused).toContain("<p>Capture</p>");

    // Plafond du total (16 Mo) : trois images de 6 Mo (encodage simulé), la
    // troisième ne passe plus et garde son texte alternatif.
    clipboard.write.mockClear();
    const sixMb = 6 * 1024 * 1024;
    expect(3 * sixMb).toBeGreaterThan(MAX_CLIPBOARD_IMAGE_BYTES);
    vi.mocked(readImageAttachment).mockImplementation(async () => ({
      base64: "A".repeat((sixMb / 3) * 4),
      mimeType: "image/png",
      filename: "x",
    }));
    mocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: ["a.png", "b.jpg", "c.webp"].map((id) =>
        attachment(id, id.split(".")[1]),
      ),
    });
    const three = JSON.stringify({
      type: "doc",
      content: ["a.png", "b.jpg", "c.webp"].map((id) => ({
        type: "image",
        attrs: { attachmentId: id, alt: id },
      })),
    });
    await copyNoteToClipboard(
      { content: three, sessionId: "session-1" },
      MESSAGES,
    );
    const html = await written("text/html");
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html.endsWith("<p>c.webp</p>")).toBe(true);
  });

  // Sous Linux, une note lourde dont la préparation dépasse les 5 s de
  // l'activation transitoire fait rejeter la voie Web (`NotAllowedError`) :
  // le greffon reprend le même HTML et le même texte, sans geste requis.
  it("falls back to the plugin with the same HTML and text when the Web write is refused", async () => {
    clipboard.write.mockRejectedValue(
      new DOMException("no", "NotAllowedError"),
    );

    await expect(
      copyNoteToClipboard({ content: NOTE, sessionId: "session-1" }, MESSAGES),
    ).resolves.toBe(true);

    expect(mocks.pluginWriteHtml).toHaveBeenCalledTimes(1);
    expect(mocks.pluginWriteHtml).toHaveBeenCalledWith(
      EXPECTED_HTML,
      noteClipboardText(NOTE),
    );
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(mocks.pluginWriteText).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Copié");
    expect(copyLogLines()).toEqual([
      ["[copy:plugin/NotAllowedError] note copied"],
    ]);
  });

  it("falls back to plain text when the plugin fails too", async () => {
    clipboard.write.mockRejectedValue(
      new DOMException("no", "NotAllowedError"),
    );
    mocks.pluginWriteHtml.mockRejectedValue(new TypeError("refusé"));

    await expect(
      copyNoteToClipboard({ content: NOTE, sessionId: "session-1" }, MESSAGES),
    ).resolves.toBe(true);

    expect(clipboard.writeText).toHaveBeenCalledWith(noteClipboardText(NOTE));
    expect(mocks.toastSuccess).toHaveBeenCalled();
    expect(copyLogLines()).toEqual([
      ["[copy:text/NotAllowedError/TypeError] note copied"],
    ]);
  });

  it("uses the plugin when ClipboardItem is missing", async () => {
    vi.stubGlobal("ClipboardItem", undefined);

    await expect(
      copyNoteToClipboard({ content: NOTE, sessionId: "session-1" }, MESSAGES),
    ).resolves.toBe(true);

    expect(clipboard.write).not.toHaveBeenCalled();
    expect(mocks.pluginWriteHtml).toHaveBeenCalledWith(
      EXPECTED_HTML,
      noteClipboardText(NOTE),
    );
    expect(copyLogLines()).toEqual([["[copy:plugin/TypeError] note copied"]]);
  });

  it("ends with the text plugin, then reports the failure", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    mocks.pluginWriteHtml.mockRejectedValue(new Error("refusé"));
    clipboard.writeText.mockRejectedValue(new Error("refusé"));

    await expect(
      copyNoteToClipboard({ content: NOTE, sessionId: "session-1" }, MESSAGES),
    ).resolves.toBe(true);
    expect(mocks.pluginWriteText).toHaveBeenCalledWith(noteClipboardText(NOTE));

    mocks.pluginWriteText.mockRejectedValue(new Error("refusé"));
    await expect(
      copyNoteToClipboard({ content: NOTE, sessionId: "session-1" }, MESSAGES),
    ).resolves.toBe(false);
    expect(mocks.toastError).toHaveBeenCalledWith("Échec");
    expect(copyLogLines().slice(-1)[0]).toEqual([
      "[copy:failed/TypeError/Error] note not copied",
    ]);
  });

  // Une ligne par copie, sans contenu : ni texte de la note, ni HTML, ni
  // base64, ni identifiant d'image ; seul le nom de l'erreur est gardé.
  it("logs one content-free line per copy", async () => {
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    expect(copyLogLines()).toEqual([["[copy:web] note copied"]]);

    clipboard.write.mockRejectedValue(
      Object.assign(new Error("Décisions <img> AQID capture.png"), {
        name: "Not<b>Allowed AQID==",
      }),
    );
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    const lines = copyLogLines();
    expect(lines).toEqual([
      ["[copy:web] note copied"],
      ["[copy:plugin/Unknown] note copied"],
    ]);
    for (const args of lines) {
      expect(args).toHaveLength(1);
      const line = String(args[0]);
      expect(line).not.toMatch(/[<>=]|base64|AQID|capture|Décisions|Dessin/);
      expect(line).toMatch(/^\[[A-Za-z0-9:/_]{1,40}\] note copied$/);
    }
  });

  it("keeps every alt text when the attachment list fails", async () => {
    mocks.attachmentList.mockResolvedValue({ status: "error", error: "x" });
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    expect(await written("text/html")).not.toContain("<img");
    expect(mocks.attachmentRead).not.toHaveBeenCalled();
  });

  // Les erreurs de fs-sync portent le texte Rust (identifiants, chemins) :
  // ni la liste ni la lecture des images n'écrivent de ligne à part.
  it("keeps a single line when the images cannot be listed or read", async () => {
    const leak = "/data/session-1/attachments/capture.png: not found";
    mocks.attachmentRead.mockResolvedValue({ status: "error", error: leak });
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    mocks.attachmentRead.mockRejectedValue(new Error(leak));
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    mocks.attachmentList.mockResolvedValue({ status: "error", error: leak });
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    mocks.attachmentList.mockRejectedValue(new Error(leak));
    await copyNoteToClipboard(
      { content: NOTE, sessionId: "session-1" },
      MESSAGES,
    );
    expect(copyLogLines()).toEqual(
      Array.from({ length: 4 }, () => ["[copy:web] note copied"]),
    );
  });
});

describe("noteClipboardText", () => {
  it("never writes an empty image in the plain text", () => {
    const content = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Texte" }] },
        { type: "image", attrs: { alt: "Perdue" } },
      ],
    });
    expect(noteClipboardText(content)).toBe("Texte\n\nPerdue");
    expect(noteClipboardText("  # Mémo en Markdown  ")).toBe(
      "# Mémo en Markdown",
    );
    expect(noteClipboardText(undefined)).toBe("");
  });
});

describe("readClipboardImages", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `i${i}.png`);
  /** Base64 factice de `bytes` octets décodés (sans remplissage). */
  const fakeImage = (bytes: number) => ({
    base64: "A".repeat((bytes / 3) * 4),
    mimeType: "image/png",
    filename: "x",
  });
  const reader = vi.mocked(readImageAttachment);

  beforeEach(() => {
    mocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: ids(12).map((id) => attachment(id, "png")),
    });
  });

  // Le plafond compte les images gardées, pas les candidates : les deux
  // dernières passent même si les dix premières sont illisibles.
  it("counts the kept images, not the candidates", async () => {
    reader.mockImplementation(async (_session, a) =>
      Number(a.attachmentId.slice(1, -4)) < 10 ? null : fakeImage(3),
    );
    const images = await readClipboardImages("session-1", ids(12));
    expect([...images.keys()]).toEqual(["i10.png", "i11.png"]);
  });

  it("stops reading once MAX_IMAGE_COUNT images are kept", async () => {
    reader.mockImplementation(async () => fakeImage(3));
    const images = await readClipboardImages("session-1", ids(12));
    expect(images.size).toBe(MAX_IMAGE_COUNT);
    expect(reader).toHaveBeenCalledTimes(MAX_IMAGE_COUNT);
  });

  // Dix photos de 7 Mo : deux gardées, et la lecture s'arrête à la
  // troisième au lieu de lire les 70 Mo.
  it("stops reading once the byte total is reached", async () => {
    reader.mockImplementation(async () => fakeImage(7 * 1024 * 1024 - 1));
    const images = await readClipboardImages("session-1", ids(10));
    expect(images.size).toBe(2);
    expect(reader).toHaveBeenCalledTimes(3);
    expect(3 * (7 * 1024 * 1024 - 1)).toBeGreaterThan(
      MAX_CLIPBOARD_IMAGE_BYTES,
    );
  });
});
