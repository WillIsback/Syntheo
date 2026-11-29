import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Relecture rendue avec le vrai Streamdown (issue 800) : une image que
// l'application n'enregistre pas (PDF du dossier, identifiant absent) ne
// s'affiche pas comme une image, même quand le résolveur de la session sait
// en donner une adresse (il résout tout fichier de attachments/, PDF compris).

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

import { UNREAD_DATA_IMAGE_FORMS } from "~/session/fixtures/proposal-data-image-forms";
import {
  proposalDocument,
  proposalMarkdownToApply,
} from "~/session/proposal-attachment-images";

const context = {
  body: JSON.stringify({
    type: "doc",
    content: [
      { type: "image", attrs: { attachmentId: "capture 1.png", alt: "Vue" } },
    ],
  }),
  knownIds: new Set(["capture 1.png"]),
};

afterEach(() => {
  cleanup();
});

describe("SummaryProposalReview with images that applying does not keep", () => {
  it.each([
    ["a file of the folder that is not an image", "attachment://notes.pdf"],
    ["a missing identifier", "attachment://absent.png"],
  ])("shows the alt text of %s, not an image", (_label, destination) => {
    render(
      <SummaryProposalReview
        sessionId="session-1"
        proposal={{
          id: "proposal-1",
          currentMarkdown: "Avant",
          proposedMarkdown: proposalMarkdownToApply(
            `Avant\n\n![Rapport](${destination})`,
            context,
          ),
          loading: false,
        }}
      />,
    );

    const review = screen.getByRole("region", {
      name: "Proposed summary edit",
    });
    expect(review.querySelector("img")).toBeNull();
    expect(review.querySelector("ins")?.textContent).toContain("Rapport");
  });

  it("still shows an image that applying keeps", () => {
    render(
      <SummaryProposalReview
        sessionId="session-1"
        proposal={{
          id: "proposal-1",
          currentMarkdown: "Avant",
          proposedMarkdown: proposalMarkdownToApply(
            "Avant\n\n![Vue](<>)",
            context,
          ),
          loading: false,
        }}
      />,
    );

    expect(document.querySelector("ins img")?.getAttribute("alt")).toBe("Vue");
  });
});

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
// Adresse data: de taille réelle (plus de 3 Ko).
const PHOTO = `data:image/jpeg;base64,${"/9j/4AAQSkZJRgABAQ".repeat(300)}`;

function documentImages(doc: unknown): number {
  if (!doc || typeof doc !== "object") return 0;
  const { type, content } = doc as { type?: string; content?: unknown[] };
  return (
    (type === "image" ? 1 : 0) +
    (content ?? []).reduce<number>(
      (sum, child) => sum + documentImages(child),
      0,
    )
  );
}

function renderProposal(currentMarkdown: string, proposed: string) {
  const proposedMarkdown = proposalMarkdownToApply(proposed, context);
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
  return {
    review: screen.getByRole("region", { name: "Proposed summary edit" }),
    written: documentImages(proposalDocument(proposedMarkdown, context)),
  };
}

// Ce que la relecture affiche comme image est ce que l'application écrit
// (issue 800) : rendu Streamdown réel face au document de proposalDocument.
describe("SummaryProposalReview shows the images that applying writes", () => {
  it.each([
    ["a data image the note lacks", `Avant\n\n![Graphique](${PIXEL})`],
    [
      "a raw HTML image",
      'Avant\n\n<img src="attachment://capture%201.png" alt="Tableau">',
    ],
    [
      "a reference image to a file that is not an image",
      "Avant\n\n![Doc][d]\n\n[d]: attachment://notes.pdf",
    ],
    [
      "a reference image to a known image",
      "Avant\n\n![Vue][v]\n\n[v]: attachment://capture%201.png",
    ],
    ["a real-sized data image", `Avant\n\n![Graphique](${PHOTO})`],
    [
      "a very long raw HTML image",
      `Avant\n\n<img alt="Tableau" src="${PHOTO}">`,
    ],
  ])("renders %s as written", (_label, proposed) => {
    const { review, written } = renderProposal("Avant", proposed);
    expect(review.querySelectorAll("img")).toHaveLength(written);
    expect(written).toBe(0);
    expect(review.querySelector("ins")?.textContent).toMatch(
      /Graphique|Tableau|Doc|Vue/,
    );
  });

  // HTML lu par la relecture (rehype-raw) et pas par md2json (issue 800).
  it.each([
    [
      "an HTML comment",
      "Avant\n\n<!-- ![Vue](attachment://capture%201.png) -->",
    ],
    [
      "an HTML block",
      "Avant\n\n<div>\n![Vue](attachment://capture%201.png)\n</div>",
    ],
  ])("renders an image hidden in %s as written", (_label, proposed) => {
    const { review, written } = renderProposal("Avant", proposed);
    expect(review.querySelectorAll("img")).toHaveLength(written);
    expect(written).toBe(0);
  });

  // Formes que le motif d'image du rapprochement ne lit pas (issue 800) :
  // Streamdown refuse l'adresse data: et n'affiche que le texte alternatif ;
  // le document écrit n'a pas d'image non plus.
  it.each(UNREAD_DATA_IMAGE_FORMS)(
    "renders a data image the note lacks, written with %s, as written",
    (_label, image, alt) => {
      const { review, written } = renderProposal("Avant", `Avant\n\n${image}`);
      expect(written).toBe(0);
      expect(review.querySelectorAll("img")).toHaveLength(written);
      expect(review.textContent).toContain(alt);
    },
  );

  it("does not show a data image the note holds as added", () => {
    const withPixel = {
      ...context,
      body: JSON.stringify({
        type: "doc",
        content: [{ type: "image", attrs: { src: PIXEL, alt: "Graphique" } }],
      }),
    };
    const markdown = `Avant\n\n![Graphique](${PIXEL})`;
    const proposedMarkdown = proposalMarkdownToApply(markdown, withPixel);
    expect(documentImages(proposalDocument(proposedMarkdown, withPixel))).toBe(
      1,
    );
    render(
      <SummaryProposalReview
        sessionId="session-1"
        proposal={{
          id: "proposal-1",
          currentMarkdown: markdown,
          proposedMarkdown,
          loading: false,
        }}
      />,
    );
    const review = screen.getByRole("region", {
      name: "Proposed summary edit",
    });
    expect(review.querySelector("ins")).toBeNull();
  });
});
