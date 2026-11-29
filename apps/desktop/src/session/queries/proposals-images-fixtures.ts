import type { Mock } from "vitest";

// Données communes aux tests d'application d'une proposition qui contient des
// images jointes (issue 800) : seuls la base et les commandes Tauri sont
// simulées, par les fichiers de test eux-mêmes (vi.mock), qui passent leurs
// simulations ici.

type ImageAttrs = Record<string, unknown>;

type ProposalMocks = {
  execute: Mock;
  executeTransaction: Mock;
  attachmentList: Mock;
};

export function imageNode(attrs: ImageAttrs) {
  return { type: "image", attrs };
}

/** Corps de note : un paragraphe puis les images données. */
export function bodyWith(...images: ImageAttrs[]): string {
  return JSON.stringify({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Avant" }] },
      ...images.map(imageNode),
    ],
  });
}

export function proposalFixtures(mocks: ProposalMocks) {
  function mockProposal(input: {
    kind?: "summary_replace" | "memo_replace";
    proposed: string;
    body: string | null;
  }) {
    const kind = input.kind ?? "summary_replace";
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: "proposal-1",
          session_id: "session-1",
          kind,
          target_id: kind === "memo_replace" ? "session-1" : "summary-1",
          base_updated_at: "2026-08-26T00:00:00Z",
          current_markdown: "Avant",
          proposed_markdown: input.proposed,
          status: "pending",
          source: "cli",
          created_at: "2026-08-26T00:00:00Z",
          updated_at: "2026-08-26T00:00:00Z",
        },
      ])
      .mockResolvedValueOnce([
        { updated_at: "2026-08-26T00:00:00Z", body: input.body },
      ])
      // Lecture des métadonnées du mémo par updateSession.
      .mockResolvedValue([]);
  }

  function knownAttachments(...ids: string[]) {
    mocks.attachmentList.mockResolvedValue({
      status: "ok",
      data: ids.map((attachmentId) => ({
        attachmentId,
        path: `/sessions/session-1/attachments/${attachmentId}`,
        extension: attachmentId.split(".").pop() ?? "",
        modifiedAt: "2026-08-26T00:00:00Z",
      })),
    });
  }

  // Corps ProseMirror écrit en base, quelle que soit la requête qui le porte.
  function writtenDoc(): { type: string; content?: unknown[] } {
    for (const call of mocks.executeTransaction.mock.calls) {
      const statements = call[0] as Array<{ params: unknown[] }>;
      for (const statement of statements) {
        for (const param of statement.params) {
          if (typeof param === "string" && param.startsWith('{"type":"doc"')) {
            return JSON.parse(param);
          }
        }
      }
    }
    throw new Error("expected a ProseMirror body write");
  }

  function writtenImages(): ImageAttrs[] {
    const images: ImageAttrs[] = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const { type, attrs, content } = node as {
        type?: string;
        attrs?: ImageAttrs;
        content?: unknown[];
      };
      if (type === "image") images.push(attrs ?? {});
      content?.forEach(visit);
    };
    visit(writtenDoc());
    return images;
  }

  function writtenText(): string {
    return JSON.stringify(writtenDoc());
  }

  return {
    mockProposal,
    knownAttachments,
    writtenDoc,
    writtenImages,
    writtenText,
  };
}
