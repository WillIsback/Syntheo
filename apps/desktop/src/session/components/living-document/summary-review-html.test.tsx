import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

// Issue 864 : la relecture d'une proposition montre exactement ce que
// md2json enregistrera. md2json écrit le HTML comme du texte : la relecture
// le montre aussi en texte, au lieu de le cacher (commentaire) ou de
// l'interpréter. Une image retirée se distingue nettement.

vi.mock("~/session/hooks/useAttachmentResolver", () => ({
  useAttachmentResolver: () => (attachmentId: string) => ({
    path: `/sessions/session-1/attachments/${attachmentId}`,
    src: `asset://localhost/sessions/session-1/attachments/${encodeURIComponent(attachmentId)}`,
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("~/session/queries", () => ({
  usePendingSessionProposals: () => [],
  useProposalImageContext: () => undefined,
}));

vi.mock("~/session/proposal-review", async () => {
  const actual = await vi.importActual<
    typeof import("~/session/proposal-review")
  >("~/session/proposal-review");
  return {
    ...actual,
    applyProposalReview: vi.fn(),
    declineProposalReview: vi.fn(),
  };
});

import { SummaryProposalReview } from "./summary-review";

afterEach(() => {
  cleanup();
});

const texts = (node: JSONContent): string =>
  (typeof node.text === "string" ? node.text : "") +
  (node.content ?? []).map(texts).join("");

function reviewText(currentMarkdown: string, proposedMarkdown: string) {
  render(
    <SummaryProposalReview
      sessionId="session-1"
      proposal={{
        id: "proposal-1",
        currentMarkdown,
        proposedMarkdown,
        loading: false,
      }}
    />,
  );
  return (
    screen.getByRole("region", { name: "Proposed summary edit" }).textContent ??
    ""
  );
}

describe("SummaryProposalReview, HTML écrit dans la proposition", () => {
  it.each([
    ["un commentaire seul", "<!-- note interne -->"],
    ["un commentaire fermé par --!>", "<!-- note --!> visible"],
    ["un commentaire dans une phrase", "Texte <!-- caché --> suite"],
    ["une balise de bloc", "<div>bloc</div>"],
  ])("montre %s en texte, comme md2json l'enregistre", (_label, line) => {
    const proposed = `Avant\n\n${line}\n\nAprès`;
    expect(texts(md2json(proposed, { stripRemoteImages: true }))).toContain(
      line,
    );

    expect(reviewText("Avant\n\nAprès", proposed)).toContain(line);
  });

  it("garde un lien automatique et le code tels quels", () => {
    const text = reviewText(
      "Avant",
      "Avant\n\nVoir <https://exemple.test/> et `<b>code</b>`.",
    );

    expect(document.querySelector("ins a")?.getAttribute("href")).toBe(
      "https://exemple.test/",
    );
    expect(text).toContain("<b>code</b>");
    expect(text).not.toContain("\\<");
  });

  it("distingue nettement une image retirée", () => {
    reviewText("Avant\n\n![Vue](attachment://capture.png)", "Avant");

    const removed = document.querySelector("del");
    expect(removed?.querySelector("img")).not.toBeNull();
    expect(removed?.getAttribute("data-removed-images")).toBe("dimmed");
  });
});
