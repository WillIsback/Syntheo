import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: vi.fn(),
  downloadDir: vi.fn(),
  exportPdf: vi.fn(),
  printPdf: vi.fn(),
  cleanupPrintFiles: vi.fn(),
  openPath: vi.fn(),
  exportText: vi.fn(),
  chooseExportPath: vi.fn(),
  session: { title: "Project review" } as { title: string; raw_md?: string },
  summaries: [] as { content: string }[],
  currentSummary: undefined as { content: string } | undefined,
  transcriptSegments: [] as unknown[],
  revealItemInDir: vi.fn(async () => ({ status: "ok" as const, data: null })),
  onOpenChange: vi.fn(),
  sharedNote: undefined as { body: unknown } | undefined,
}));

vi.mock("@tauri-apps/api/path", () => ({
  downloadDir: mocks.downloadDir,
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@syntheo/plugin-export", () => ({
  commands: {
    export: mocks.exportPdf,
    exportText: mocks.exportText,
    chooseExportPath: mocks.chooseExportPath,
    printPdf: mocks.printPdf,
    cleanupPrintFiles: mocks.cleanupPrintFiles,
  },
}));
vi.mock("@syntheo/plugin-opener2", () => ({
  commands: {
    revealItemInDir: mocks.revealItemInDir,
    openPath: mocks.openPath,
  },
}));
vi.mock("~/settings/queries", () => ({
  getStoredSettingValues: mocks.settings,
}));
vi.mock("~/session/queries", () => ({
  useSession: () => mocks.session,
  useEnhancedNote: () => mocks.currentSummary,
  useEnhancedNoteRecords: () => mocks.summaries,
  useSessionParticipants: () => [],
}));
vi.mock("~/session/components/note-input/transcript/export-data", () => ({
  useTranscriptExportSegments: () => ({
    data: mocks.transcriptSegments,
    isLoading: false,
  }),
}));
vi.mock("~/stt/queries", () => ({ useSessionTranscriptMetadata: () => [] }));
vi.mock("~/shared-notes/cache", () => ({
  useDurableSharedNote: (_viewer: string | null, shareId: string) => ({
    data: shareId ? mocks.sharedNote : undefined,
  }),
}));

import { ExportModal } from "./export-modal";
import { IMAGE_SLOT_CLOSE, IMAGE_SLOT_OPEN } from "./export-utils";

const doc = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });

// Par défaut, une note avec un résumé (cas de la plupart des tests).
function resetNote() {
  mocks.session = { title: "Project review" };
  mocks.summaries = [{ content: doc("Summary body") }];
  mocks.currentSummary = undefined;
  mocks.transcriptSegments = [];
}
import { PRINT_CLEANUP_DELAY_MS } from "./print-pdf";

function renderModal(
  currentView: React.ComponentProps<typeof ExportModal>["currentView"] = {
    type: "raw",
  },
) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ExportModal
        sessionId="session-1"
        currentView={currentView}
        open
        onOpenChange={mocks.onOpenChange}
      />
    </QueryClientProvider>,
  );
}

describe("ExportModal destination", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetNote();
    mocks.settings.mockResolvedValue({ values: {} });
    mocks.downloadDir.mockResolvedValue("/Users/test/Downloads");
    mocks.exportPdf.mockResolvedValue({ status: "ok", data: null });
    mocks.exportText.mockResolvedValue({ status: "ok", data: null });
    mocks.printPdf.mockResolvedValue({
      status: "ok",
      data: "/cache/print/Project review-0f8c.pdf",
    });
    mocks.cleanupPrintFiles.mockResolvedValue({ status: "ok", data: null });
    mocks.openPath.mockResolvedValue({ status: "ok", data: null });
  });
  afterEach(cleanup);

  it.each([
    ["PDF", "pdf"],
    ["TXT", "txt"],
    ["Markdown", "md"],
    ["Org", "org"],
  ])("writes %s to the saved export folder", async (label, extension) => {
    mocks.settings.mockResolvedValue({
      values: { export_directory: "/Volumes/Work/Exports" },
    });
    renderModal();
    fireEvent.click(screen.getByRole("radio", { name: label }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.onOpenChange).toHaveBeenCalledWith(false));
    const writer = extension === "pdf" ? mocks.exportPdf : mocks.exportText;
    // Le PDF reçoit la session, pour ses images jointes (issue 807) ; un
    // export texte sans image jointe ne passe ni session ni repères (832).
    expect(writer).toHaveBeenCalledWith(
      ...[
        expect.stringMatching(
          new RegExp(
            `^/Volumes/Work/Exports/Project review_.*\\.${extension}$`,
          ),
        ),
        ...(extension === "pdf"
          ? [expect.any(Object), "session-1"]
          : [expect.any(String), null, null]),
      ],
    );
    expect(mocks.revealItemInDir).toHaveBeenCalledWith(writer.mock.calls[0][0]);
    expect(mocks.downloadDir).not.toHaveBeenCalled();
  });

  it.each([undefined, ""])(
    "uses Downloads when the preference is %s",
    async (directory) => {
      mocks.settings.mockResolvedValue({
        values: { export_directory: directory },
      });
      renderModal();
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(mocks.exportPdf).toHaveBeenCalledWith(
          expect.stringMatching(/^\/Users\/test\/Downloads\//),
          expect.any(Object),
          "session-1",
        ),
      );
    },
  );

  it("does not export to Downloads if reading the saved preference fails", async () => {
    mocks.settings.mockRejectedValue(new Error("Database unavailable"));
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(mocks.downloadDir).not.toHaveBeenCalled();
    expect(mocks.exportPdf).not.toHaveBeenCalled();
  });

  it("keeps the modal open and shows write failures", async () => {
    mocks.exportText.mockResolvedValue({
      status: "error",
      error: "Permission denied",
    });
    renderModal();
    fireEvent.click(screen.getByRole("radio", { name: "Markdown" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Check the export location in Settings",
    );
    expect(mocks.onOpenChange).not.toHaveBeenCalled();
    expect(mocks.revealItemInDir).not.toHaveBeenCalled();
  });
});

describe("ExportModal : exporter ou imprimer (issue 374)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetNote();
    mocks.settings.mockResolvedValue({ values: {} });
    mocks.downloadDir.mockResolvedValue("/Users/test/Downloads");
    mocks.exportPdf.mockResolvedValue({ status: "ok", data: null });
    mocks.printPdf.mockResolvedValue({
      status: "ok",
      data: "/cache/print/Project review-0f8c.pdf",
    });
    mocks.cleanupPrintFiles.mockResolvedValue({ status: "ok", data: null });
    mocks.openPath.mockResolvedValue({ status: "ok", data: null });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("s'intitule « Exporter ou imprimer » et propose Enregistrer et Imprimer…", () => {
    renderModal();

    expect(
      screen.getByRole("dialog", { name: "Export or print" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Print…" })).toBeTruthy();
    expect(
      screen.getByText("The PDF opens in your reader. Choose Print."),
    ).toBeTruthy();
  });

  it("affiche le dossier d'enregistrement par défaut : Téléchargements", async () => {
    renderModal();

    const folder = await screen.findByText("Saved in Downloads");
    expect(folder.getAttribute("title")).toBe("/Users/test/Downloads");
  });

  it("affiche le dossier choisi dans les paramètres", async () => {
    mocks.settings.mockResolvedValue({
      values: {
        export_directory: "C:\\Users\\Anne\\Documents\\Comptes rendus",
      },
    });
    renderModal();

    const folder = await screen.findByText("Saved in Comptes rendus");
    expect(folder.getAttribute("title")).toBe(
      "C:\\Users\\Anne\\Documents\\Comptes rendus",
    );
  });

  it("Imprimer… crée le PDF temporaire, l'ouvre dans le lecteur, puis le nettoie", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderModal();
    // TXT choisi : l'impression passe quand même par le PDF.
    fireEvent.click(screen.getByRole("radio", { name: "TXT" }));

    fireEvent.click(screen.getByRole("button", { name: "Print…" }));

    await waitFor(() => expect(mocks.onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.printPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ title: "Project review" }),
      }),
      "session-1",
    );
    expect(mocks.exportPdf).not.toHaveBeenCalled();
    expect(mocks.exportText).not.toHaveBeenCalled();
    expect(mocks.openPath).toHaveBeenCalledWith(
      "/cache/print/Project review-0f8c.pdf",
    );
    expect(mocks.printPdf.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.openPath.mock.invocationCallOrder[0],
    );
    expect(mocks.revealItemInDir).not.toHaveBeenCalled();

    // Le lecteur a le temps d'ouvrir le fichier avant le nettoyage.
    expect(mocks.cleanupPrintFiles).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PRINT_CLEANUP_DELAY_MS - 1_000);
    expect(mocks.cleanupPrintFiles).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(mocks.cleanupPrintFiles).toHaveBeenCalledOnce();
  });

  // Issue 807 : le PDF et l'impression reçoivent l'image jointe sous
  // attachment://, avec la session où le plugin la lit.
  it.each([
    ["Save", "export"],
    ["Print…", "print"],
  ])("passe l'image jointe et la session au PDF (%s)", async (button, kind) => {
    mocks.summaries = [
      {
        content: JSON.stringify({
          type: "doc",
          content: [
            {
              type: "image",
              attrs: { alt: "Graphique", attachmentId: "graphique 1.png" },
            },
          ],
        }),
      },
    ];
    mocks.session = {
      title: "Project review",
      raw_md: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { alt: "Croquis", attachmentId: "croquis.jpg" },
          },
        ],
      }),
    };
    renderModal();
    fireEvent.click(screen.getByRole("checkbox", { name: "Memo" }));
    fireEvent.click(screen.getByRole("button", { name: button }));

    const call = kind === "export" ? mocks.exportPdf : mocks.printPdf;
    await waitFor(() => expect(call).toHaveBeenCalled());
    const [input, sessionId] =
      kind === "export" ? call.mock.calls[0].slice(1) : call.mock.calls[0];
    expect(sessionId).toBe("session-1");
    expect(input.enhancedMd).toContain(
      "![Graphique](attachment://graphique%201.png",
    );
    expect(input.memoMd).toContain("![Croquis](attachment://croquis.jpg");
  });

  it("n'utilise jamais l'impression de la page web", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Print…" }));

    await waitFor(() => expect(mocks.openPath).toHaveBeenCalled());
    expect(print).not.toHaveBeenCalled();
    print.mockRestore();
  });

  it("garde la fenêtre ouverte et prévient si le PDF ne s'ouvre pas", async () => {
    mocks.openPath.mockResolvedValue({ status: "error", error: "no reader" });
    renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Print…" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not open the PDF to print",
    );
    expect(mocks.onOpenChange).not.toHaveBeenCalled();
  });
});

describe("ExportModal : contenu par défaut (issue 615)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetNote();
    mocks.settings.mockResolvedValue({ values: {} });
    mocks.downloadDir.mockResolvedValue("/Users/test/Downloads");
    mocks.exportText.mockResolvedValue({ status: "ok", data: null });
  });
  afterEach(cleanup);

  const box = (name: string) =>
    screen.getByRole("checkbox", { name }) as HTMLInputElement;

  async function exportMarkdown() {
    fireEvent.click(screen.getByRole("radio", { name: "Markdown" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.exportText).toHaveBeenCalled());
    return mocks.exportText.mock.calls[0][1] as string;
  }

  it("checks the memo of a note without summary and disables empty sections", async () => {
    mocks.summaries = [];
    mocks.session = { title: "Project review", raw_md: doc("Memo body") };
    renderModal();

    expect(box("Memo").checked).toBe(true);
    expect(box("Summary").checked).toBe(false);
    expect(box("Summary").disabled).toBe(true);
    expect(box("Transcript").disabled).toBe(true);
    expect(await exportMarkdown()).toContain("Memo body");
  });

  it("checks the transcript when the note has neither summary nor memo", () => {
    mocks.summaries = [];
    mocks.transcriptSegments = [{ speaker: "A", text: "Hello" }];
    renderModal();

    expect(box("Transcript").checked).toBe(true);
    expect(box("Memo").disabled).toBe(true);
  });

  it("exports the summary from the memo tab", async () => {
    mocks.session = { title: "Project review", raw_md: doc("Memo body") };
    renderModal({ type: "raw" });

    expect(box("Summary").checked).toBe(true);
    expect(box("Memo").checked).toBe(false);
    expect(box("Memo").disabled).toBe(false);
    expect(await exportMarkdown()).toContain("Summary body");
  });

  it("exports the summary shown in its tab", async () => {
    mocks.currentSummary = { content: doc("Second summary") };
    renderModal({ type: "enhanced", id: "summary-2" });

    expect(await exportMarkdown()).toContain("Second summary");
  });

  // Issue 832 : en .md, une image jointe devient un repère que le plugin
  // remplace par un lien vers son fichier, écrit à côté de l'export ; la
  // session et les repères lui sont passés. Le .txt garde le texte seul.
  const imageSummary = () => [
    {
      content: JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Ventes" }] },
          {
            type: "image",
            attrs: { alt: "Graphique", attachmentId: "graphique 1.png" },
          },
        ],
      }),
    },
  ];

  it("hands attached images to the plugin, which writes them next to the file", async () => {
    mocks.summaries = imageSummary();
    renderModal();

    const content = await exportMarkdown();
    expect(content).toContain(
      `Ventes\n\n${IMAGE_SLOT_OPEN}0${IMAGE_SLOT_CLOSE}`,
    );
    expect(content).not.toContain("attachment://");
    const [, , sessionId, images] = mocks.exportText.mock.calls[0];
    expect(sessionId).toBe("session-1");
    expect(images).toEqual([
      { attachmentId: "graphique 1.png", fallback: "Graphique" },
    ]);
  });

  it("keeps only the alternative text in a plain text export", async () => {
    mocks.summaries = imageSummary();
    renderModal();

    fireEvent.click(screen.getByRole("radio", { name: "TXT" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.exportText).toHaveBeenCalled());
    const [, content, sessionId, images] = mocks.exportText.mock.calls[0];
    expect(content).toContain("Ventes\n\nGraphique");
    expect(sessionId).toBeNull();
    expect(images).toBeNull();
  });

  it("keeps an explicit choice", async () => {
    mocks.session = { title: "Project review", raw_md: doc("Memo body") };
    renderModal();

    fireEvent.click(box("Memo"));
    fireEvent.click(box("Summary"));

    const content = await exportMarkdown();
    expect(content).toContain("Memo body");
    expect(content).not.toContain("Summary body");
  });

  it("asks where to save when the system has no Downloads folder", async () => {
    mocks.downloadDir.mockRejectedValue(new Error("unknown path null"));
    mocks.chooseExportPath.mockResolvedValue({
      status: "ok",
      data: "/home/anne/compte-rendu.md",
    });
    renderModal();

    await exportMarkdown();

    expect(mocks.chooseExportPath).toHaveBeenCalledWith(
      expect.stringMatching(/^Project review_.*\.md$/),
      "md",
    );
    expect(mocks.exportText).toHaveBeenCalledWith(
      "/home/anne/compte-rendu.md",
      expect.any(String),
      null,
      null,
    );
    await waitFor(() => expect(mocks.onOpenChange).toHaveBeenCalledWith(false));
  });

  it("stays open without writing when « Save as » is canceled", async () => {
    mocks.downloadDir.mockRejectedValue(new Error("unknown path null"));
    mocks.chooseExportPath.mockResolvedValue({ status: "ok", data: null });
    renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.chooseExportPath).toHaveBeenCalled());
    expect(mocks.exportPdf).not.toHaveBeenCalled();
    expect(mocks.onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
