import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRef, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LivingDocument, type LivingDocumentProps } from "./index";

import { requestDrawingInNotes } from "~/drawing/frame/notes-drawing-request";
import { noteFingerprint } from "~/session/note-fingerprint";
import type { Tab } from "~/store/zustand/tabs";

const mocks = vi.hoisted(() => ({
  noSummary: false,
  rawMounts: 0,
  enhancedContent: "## Décisions" as string | undefined,
  enhanceStatus: "success" as string,
  colorNotes: true,
  updateSession: vi.fn(() => Promise.resolve()),
  onRegenerate: vi.fn((_templateId: string | null) => Promise.resolve()),
  sourceNoteFingerprint: null as string | null,
  summaryOff: false,
  proposal: null as null | {
    id: string;
    currentMarkdown: string;
    proposedMarkdown: string;
  },
}));

vi.mock("./summary-review", () => ({
  useSummaryProposal: () => mocks.proposal,
  SummaryProposalReview: (props: { proposal: { id: string } }) => (
    <div data-testid="summary-review">{props.proposal.id}</div>
  ),
}));

vi.mock("./living-document.css", () => ({}));

vi.mock("../note-input/raw", () => ({
  RawEditor: (props: { placeholder?: string }) => {
    useEffect(() => {
      mocks.rawMounts += 1;
    }, []);
    return <div data-testid="raw-editor">{props.placeholder}</div>;
  },
}));

vi.mock("../note-input/enhanced", () => ({
  Enhanced: (props: {
    enhancedNoteId: string;
    noteLines?: readonly string[];
  }) => (
    <div
      data-testid="enhanced-editor"
      data-note-lines={JSON.stringify(props.noteLines ?? [])}
    >
      {props.enhancedNoteId}
    </div>
  ),
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) =>
    key === "color_notes_in_summary" ? mocks.colorNotes : undefined,
}));

vi.mock("../title-input", () => ({
  TitleInput: (props: {
    variant?: string;
    onTransferContentToEditor?: (content: string) => void;
  }) => (
    <input
      aria-label="Session title"
      data-variant={props.variant}
      onKeyDown={() => props.onTransferContentToEditor?.(" budget")}
    />
  ),
}));

vi.mock("./fiche", () => ({
  PrepareFiche: (props: { onSelectTemplate: (id: string) => void }) => (
    <button type="button" onClick={() => props.onSelectTemplate("tpl-1")}>
      Fiche
    </button>
  ),
}));

vi.mock("./meta", () => ({
  NoteMeta: (props: { children?: React.ReactNode }) => (
    <div data-testid="note-meta">{props.children}</div>
  ),
}));

vi.mock("./summary-switcher", () => ({
  SummarySwitcher: (props: {
    currentNoteId: string | null;
    onSelectView: (view: unknown) => void;
  }) =>
    props.currentNoteId ? (
      <div data-testid="summary-switcher">
        <button
          type="button"
          onClick={() => props.onSelectView({ kind: "notes" })}
        >
          My notes
        </button>
        <button
          type="button"
          onClick={() => props.onSelectView({ kind: "summary" })}
        >
          Summary
        </button>
        <button
          type="button"
          onClick={() =>
            props.onSelectView({ kind: "version", versionId: "version-1" })
          }
        >
          Version 1
        </button>
      </div>
    ) : null,
}));

vi.mock("streamdown", () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="markdown">{children}</div>
  ),
}));

vi.mock("~/session/hooks/useAttachmentResolver", () => ({
  useAttachmentResolver: () => () => null,
}));

vi.mock("~/session/components/note-input/enhanced-actions", () => ({
  useEnhancedNoteActions: () => ({
    isGenerating: false,
    summaryOff: mocks.summaryOff,
    onRegenerate: mocks.onRegenerate,
  }),
}));

vi.mock("~/db/write-queue", () => ({
  flushDatabaseWrites: () => Promise.resolve(),
}));

vi.mock("~/session/components/note-input/transcript", () => ({
  Transcript: () => <div data-testid="transcript" />,
}));

// Testé à part (transcription-failure.test.tsx).
vi.mock("./transcription-failure", () => ({
  TranscriptionFailureNotice: () => null,
}));

vi.mock("./live-transcription-language", () => ({
  LiveTranscriptionLanguage: () => null,
}));

vi.mock("~/ai/hooks", () => ({
  useAITaskTask: () => ({ status: mocks.enhanceStatus }),
}));

vi.mock("~/session/queries", () => ({
  useEnhancedNote: () =>
    mocks.noSummary
      ? null
      : {
          content: mocks.enhancedContent,
          sourceNoteFingerprint: mocks.sourceNoteFingerprint,
        },
  useSession: () => ({ raw_md: '{"type":"doc"}' }),
  useSummaryVersions: () =>
    mocks.noSummary
      ? []
      : [
          {
            id: "version-1",
            documentId: "note-1",
            version: 1,
            title: "Summary",
            templateId: "",
            markdown: "Ancienne synthèse",
            generatedAt: "2026-11-08T11:05:00.000Z",
            supersededAt: "2026-11-08T14:32:00.000Z",
          },
        ],
  useUpdateSession: () => mocks.updateSession,
}));

vi.mock("~/session/editor-activity", () => ({
  registerCanonicalSessionEditor: vi.fn(),
  unregisterCanonicalSessionEditor: vi.fn(),
}));

const tab = {
  type: "sessions",
  id: "session-1",
  active: true,
  pinned: false,
  slotId: "slot-1",
  state: { view: null, autoStart: null },
} as Extract<Tab, { type: "sessions" }>;

function makeProps(
  overrides: Partial<LivingDocumentProps> = {},
): LivingDocumentProps {
  return {
    tab,
    stage: "prepare",
    sessionMode: "inactive",
    rawMd: "",
    sessionTitle: "Point d'équipe",
    editorTabs: [{ type: "raw" }],
    currentTab: { type: "raw" },
    onSelectView: vi.fn(),
    editorRef: createRef(),
    scrollRef: createRef(),
    onContainerMouseDown: vi.fn(),
    onViewReady: vi.fn(),
    onViewDisposed: vi.fn(),
    transcriptEditMode: false,
    ...overrides,
  };
}

describe("LivingDocument", () => {
  beforeEach(() => {
    mocks.noSummary = false;
    mocks.rawMounts = 0;
    mocks.enhancedContent = "## Décisions";
    mocks.enhanceStatus = "success";
    mocks.colorNotes = true;
    mocks.updateSession.mockClear();
    mocks.onRegenerate.mockClear();
    mocks.sourceNoteFingerprint = null;
    mocks.summaryOff = false;
    mocks.proposal = null;
  });

  afterEach(() => {
    cleanup();
  });

  it("prepares: serif title, fiche and a free notes area in a 760px column", () => {
    render(<LivingDocument {...makeProps()} />);

    expect(
      screen
        .getByRole("textbox", { name: "Session title" })
        .getAttribute("data-variant"),
    ).toBe("document");
    expect(screen.getByRole("button", { name: "Fiche" })).not.toBeNull();
    expect(screen.getByTestId("raw-editor").textContent).toContain(
      "Note here what you want to remember",
    );
    expect(document.querySelector("[data-transcript-margin]")).toBeNull();
    expect(document.querySelector(".max-w-\\[760px\\]")).not.toBeNull();
  });

  // Issue 436 : la capsule flottante (22px du bas, 46px de haut) ne recouvre
  // pas la fin du document, quelle que soit l'étape.
  it.each(["prepare", "listen", "synthesis"] as const)(
    "%s: leaves room under the document for the floating capsule",
    (stage) => {
      render(
        <LivingDocument
          {...makeProps({
            stage,
            sessionMode: stage === "listen" ? "active" : "inactive",
            editorTabs: [{ type: "enhanced", id: "note-1" }],
            currentTab: { type: "enhanced", id: "note-1" },
          })}
        />,
      );

      const scroller = screen
        .getByRole("textbox", { name: "Session title" })
        .closest(".overflow-y-auto");
      expect(scroller?.className).toContain("scroll-pb-[calc(22px+46px+2rem)]");
      expect(scroller?.firstElementChild?.className).toContain(
        "pb-[calc(22px+46px+4rem)]",
      );
    },
  );

  it("stores the meeting type as the summary template", () => {
    render(<LivingDocument {...makeProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Fiche" }));

    expect(mocks.updateSession).toHaveBeenCalledWith({
      raw_md: '{"type":"doc"}',
      raw_template_id: "tpl-1",
    });
  });

  it("listens: notes on the left, scrolling transcript in a 280px margin", () => {
    const view = render(<LivingDocument {...makeProps()} />);
    view.rerender(
      <LivingDocument
        {...makeProps({ stage: "listen", sessionMode: "active" })}
      />,
    );

    const margin = screen.getByRole("complementary", { name: "Transcription" });
    expect(margin.querySelector("[data-testid='transcript']")).not.toBeNull();
    expect(
      document.querySelector(".grid-cols-\\[minmax\\(0\\,1fr\\)_280px\\]"),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Fiche" })).toBeNull();
    // Le même éditeur de notes reste monté entre Préparer et Écouter.
    expect(mocks.rawMounts).toBe(1);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  const notesMd = JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "budget ok" }] },
    ],
  });

  // Issue 719 : pas de légende « Complété par Syntheo » sans compte rendu.
  it("shows no provenance legend before the first summary", () => {
    mocks.noSummary = true;
    render(
      <LivingDocument
        {...makeProps({
          stage: "synthesis",
          rawMd: notesMd,
          editorTabs: [{ type: "enhanced", id: "note-1" }],
          currentTab: { type: "enhanced", id: "note-1" },
        })}
      />,
    );

    expect(screen.queryByText("Completed by Syntheo")).toBeNull();
  });

  it("synthesises: one summary where the notes are colored, and the seal", () => {
    render(
      <LivingDocument
        {...makeProps({
          stage: "synthesis",
          rawMd: notesMd,
          editorTabs: [{ type: "enhanced", id: "note-1" }],
          currentTab: { type: "enhanced", id: "note-1" },
        })}
      />,
    );

    expect(screen.getByText("Your notes", { selector: "span" })).not.toBeNull();
    expect(screen.getByText("Completed by Syntheo")).not.toBeNull();
    const summary = screen.getByTestId("enhanced-editor");
    expect(summary.closest("[data-provenance='ai']")).not.toBeNull();
    expect(summary.getAttribute("data-note-lines")).toBe('["budget ok"]');
    // Un seul bloc : pas de section « Vos notes » séparée.
    expect(screen.queryByTestId("raw-editor")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your notes" })).toBeNull();
    expect(document.querySelector("[data-note-seal]")).not.toBeNull();
  });

  it("synthesises in two blocks when note coloring is off", () => {
    mocks.colorNotes = false;
    render(
      <LivingDocument
        {...makeProps({
          stage: "synthesis",
          rawMd: notesMd,
          editorTabs: [{ type: "enhanced", id: "note-1" }],
          currentTab: { type: "enhanced", id: "note-1" },
        })}
      />,
    );

    const summary = screen.getByTestId("enhanced-editor");
    expect(summary.closest("[data-provenance='ai']")).not.toBeNull();
    expect(summary.getAttribute("data-note-lines")).toBe("[]");
    expect(
      screen.getByTestId("raw-editor").closest("[data-provenance='user']"),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Your notes" })).not.toBeNull();
    expect(document.querySelector("[data-note-seal]")).not.toBeNull();
  });

  it("keeps the full transcript reachable from the margin after the meeting", () => {
    render(
      <LivingDocument
        {...makeProps({
          stage: "synthesis",
          editorTabs: [{ type: "enhanced", id: "note-1" }],
          currentTab: { type: "enhanced", id: "note-1" },
          onTranscriptEditModeChange: vi.fn(),
        })}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Transcription" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-transcript-margin]")).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByRole("complementary", { name: "Transcription" }),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).not.toBeNull();
  });

  it("waits for the summary to finish before sealing it", () => {
    mocks.enhanceStatus = "generating";
    render(
      <LivingDocument
        {...makeProps({
          stage: "synthesis",
          editorTabs: [{ type: "enhanced", id: "note-1" }],
          currentTab: { type: "enhanced", id: "note-1" },
        })}
      />,
    );

    expect(document.querySelector("[data-note-seal]")).toBeNull();
  });

  it("reviews a pending summary edit in place of the summary", () => {
    mocks.proposal = {
      id: "request-1",
      currentMarkdown: "Avant",
      proposedMarkdown: "Après",
    };
    render(
      <LivingDocument
        {...makeProps({
          stage: "synthesis",
          editorTabs: [{ type: "enhanced", id: "note-1" }],
          currentTab: { type: "enhanced", id: "note-1" },
        })}
      />,
    );

    const review = screen.getByTestId("summary-review");
    expect(review.textContent).toBe("request-1");
    expect(review.closest("[data-provenance='ai']")).not.toBeNull();
    expect(screen.queryByTestId("enhanced-editor")).toBeNull();
    // Les notes de l'utilisateur restent visibles sous la revue ; pas de sceau
    // tant que la proposition attend.
    expect(screen.getAllByTestId("raw-editor")).toHaveLength(1);
    expect(document.querySelector("[data-note-seal]")).toBeNull();
  });

  it("returns to the single colored summary once the edit is accepted or rejected", () => {
    mocks.proposal = {
      id: "request-1",
      currentMarkdown: "Avant",
      proposedMarkdown: "Après",
    };
    const props = makeProps({
      stage: "synthesis",
      rawMd: notesMd,
      editorTabs: [{ type: "enhanced", id: "note-1" }],
      currentTab: { type: "enhanced", id: "note-1" },
    });
    const view = render(<LivingDocument {...props} />);
    // Exception voulue (issue 365) : deux blocs pendant la revue.
    expect(screen.getAllByTestId("raw-editor")).toHaveLength(1);

    mocks.proposal = null;
    view.rerender(<LivingDocument {...props} />);

    const summary = screen.getByTestId("enhanced-editor");
    expect(summary.getAttribute("data-note-lines")).toBe('["budget ok"]');
    expect(screen.queryByTestId("raw-editor")).toBeNull();
    expect(document.querySelector("[data-note-seal]")).not.toBeNull();
  });

  // Issue 415 : « Mes notes | Synthèse · vN ».
  const synthesisProps = () =>
    makeProps({
      stage: "synthesis",
      rawMd: notesMd,
      editorTabs: [{ type: "enhanced", id: "note-1" }],
      currentTab: { type: "enhanced", id: "note-1" },
    });

  // Retour de l'alpha 0.10.0-1 : dessiner depuis une synthèse déjà générée.
  it("switches to my notes when a drawing is asked from the summary", async () => {
    render(<LivingDocument {...synthesisProps()} />);
    expect(screen.getByTestId("enhanced-editor")).not.toBeNull();

    let handled = false;
    await act(async () => {
      handled = requestDrawingInNotes("session-1");
    });

    expect(handled).toBe(true);
    expect(screen.queryByTestId("enhanced-editor")).toBeNull();
    expect(screen.getByTestId("raw-editor")).not.toBeNull();
  });

  it("shows the raw notes, still editable, from the selector", () => {
    const props = synthesisProps();
    render(<LivingDocument {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "My notes" }));

    expect(screen.queryByTestId("enhanced-editor")).toBeNull();
    const notes = screen.getByTestId("raw-editor");
    expect(notes.closest("[data-provenance='user']")).not.toBeNull();
    // Pas de bandeau sans empreinte connue de la note d'origine.
    expect(document.querySelector("[data-regenerate-banner]")).toBeNull();
    // L'onglet reste sur la synthèse : export et impression la gardent.
    expect(props.onSelectView).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Summary" }));
    expect(screen.getByTestId("enhanced-editor")).not.toBeNull();
  });

  it("offers to regenerate once the notes changed since the summary", async () => {
    mocks.sourceNoteFingerprint = noteFingerprint(
      JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "budget" }] },
        ],
      }),
    );
    render(<LivingDocument {...synthesisProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "My notes" }));

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate with my notes" }),
    );

    await waitFor(() => expect(mocks.onRegenerate).toHaveBeenCalledWith(null));
    // Retour sur la synthèse pour suivre la nouvelle version.
    expect(screen.getByTestId("enhanced-editor")).not.toBeNull();
  });

  // Synthèse coupée (issue 707) : pas de régénération proposée.
  it("hides the banner when summaries are turned off", () => {
    mocks.summaryOff = true;
    mocks.sourceNoteFingerprint = noteFingerprint(
      JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "budget" }] },
        ],
      }),
    );
    render(<LivingDocument {...synthesisProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "My notes" }));

    expect(document.querySelector("[data-regenerate-banner]")).toBeNull();
  });

  it("hides the banner while the notes match the summary", () => {
    mocks.sourceNoteFingerprint = noteFingerprint(notesMd);
    render(<LivingDocument {...synthesisProps()} />);
    fireEvent.click(screen.getByRole("button", { name: "My notes" }));

    expect(document.querySelector("[data-regenerate-banner]")).toBeNull();
  });

  it("shows an earlier version read only until going back to the current one", () => {
    render(<LivingDocument {...synthesisProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Version 1" }));

    expect(screen.queryByTestId("enhanced-editor")).toBeNull();
    const version = document.querySelector("[data-summary-version]");
    expect(version?.textContent).toContain("Ancienne synthèse");
    expect(version?.querySelector("[aria-readonly='true']")).not.toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Back to current version" }),
    );
    expect(screen.getByTestId("enhanced-editor")).not.toBeNull();
  });

  it("shows only the user notes when no summary exists", () => {
    render(<LivingDocument {...makeProps({ stage: "synthesis" })} />);

    expect(screen.queryByTestId("enhanced-editor")).toBeNull();
    expect(screen.getAllByTestId("raw-editor")).toHaveLength(1);
    expect(document.querySelector("[data-note-seal]")).toBeNull();
  });
  // Issue 995 : la suite du titre coupée par Entrée arrive en tête de la
  // note ; elle partait vers une fonction absente.
  it("envoie la suite du titre coupée par Entrée en tête de la note", () => {
    const insertAtStartAndFocus = vi.fn();
    const editorRef = {
      current: { commands: { insertAtStartAndFocus } },
    } as unknown as LivingDocumentProps["editorRef"];
    render(<LivingDocument {...makeProps({ editorRef })} />);

    fireEvent.keyDown(screen.getByLabelText("Session title"), {
      key: "Enter",
    });

    expect(insertAtStartAndFocus).toHaveBeenCalledWith(" budget", undefined);
  });
});
