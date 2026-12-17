import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TranscriptEmptyState } from "./empty";

describe("TranscriptEmptyState", () => {
  afterEach(() => {
    cleanup();
  });

  it("lets users stop batch transcription", () => {
    const onStopTranscription = vi.fn();

    render(
      <TranscriptEmptyState
        isBatching
        phase="transcribing"
        onStopTranscription={onStopTranscription}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop transcription" }));

    expect(onStopTranscription).toHaveBeenCalledTimes(1);
  });

  it("shows the remaining time once the progress can be extrapolated", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const { rerender } = render(
        <TranscriptEmptyState
          isBatching
          phase="transcribing"
          percentage={0.1}
        />,
      );
      expect(screen.getByText("10% complete")).not.toBeNull();
      expect(document.querySelector("[data-remaining-time]")).toBeNull();

      vi.setSystemTime(60_000);
      rerender(
        <TranscriptEmptyState
          isBatching
          phase="transcribing"
          percentage={0.2}
        />,
      );

      act(() => {
        vi.advanceTimersByTime(1_000);
      });

      // 10 % par minute : il reste 8 minutes.
      expect(screen.getByText("About 8 min remaining")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // Issue 970 : en français, les deux boutons côte à côte dépassaient la
  // marge (~280 px) ; ils passent à la ligne au lieu de déborder.
  it("wraps the import buttons instead of overflowing a narrow margin", () => {
    render(
      <TranscriptEmptyState
        isBatching={false}
        onUploadAudio={vi.fn()}
        onUploadTranscript={vi.fn()}
      />,
    );

    const row = screen.getByRole("button", { name: "Upload media" })
      .parentElement as HTMLElement;
    expect(row.className.split(" ")).toEqual(
      expect.arrayContaining(["flex-wrap", "justify-center"]),
    );
  });

  it("hides the stop control while importing audio", () => {
    render(<TranscriptEmptyState isBatching phase="importing" />);

    expect(
      screen.queryByRole("button", { name: "Stop transcription" }),
    ).toBeNull();
  });

  // Aucun audio conservé : rien à retranscrire.
  it("uses the same error hierarchy without offering re-transcription", () => {
    render(
      <TranscriptEmptyState error="The transcription provider timed out." />,
    );

    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.getByText("Transcription failed").className).toContain(
      "text-base",
    );
    expect(
      screen.getByText("The transcription provider timed out.").className,
    ).toContain("text-sm");

    expect(screen.queryByRole("button", { name: "Re-transcribe" })).toBeNull();
  });
  // Issue 975 : sans bouton d'import, l'écran n'invite pas à téléverser.
  it("does not ask to upload when no import button is offered", () => {
    render(<TranscriptEmptyState />);

    expect(screen.getByText("No transcript available")).toBeTruthy();
    expect(
      screen.queryByText(
        "Upload media or a transcript file to populate this note.",
      ),
    ).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the upload hint next to the import buttons", () => {
    render(<TranscriptEmptyState onUploadAudio={vi.fn()} />);

    expect(
      screen.getByText(
        "Upload media or a transcript file to populate this note.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload media" })).toBeTruthy();
  });
});
