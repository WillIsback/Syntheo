import { beforeEach, describe, expect, it, vi } from "vitest";

import { trackPendingSoftDelete } from "./pending-soft-deletes";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  executeTransaction: vi.fn(
    (_statements: Array<{ sql: string; params: unknown[] }>) =>
      Promise.resolve([1]),
  ),
  createSession: vi.fn(() =>
    Promise.resolve({ status: "ok", data: "session-1" }),
  ),
  softDeleteSession: vi.fn(() =>
    Promise.resolve({
      status: "ok" as const,
      data: { id: "session-1", title: "Planning" } as {
        id: string;
        title: string;
      } | null,
    }),
  ),
  restoreDeletedSession: vi.fn(() =>
    Promise.resolve({ status: "ok", data: "restored" }),
  ),
  addSessionParticipant: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  removeSessionParticipant: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  persistChatSessionProposal: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  setSessionProposalStatus: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  attachmentList: vi.fn((_sessionId: string): Promise<unknown> =>
    Promise.resolve({ status: "ok", data: [] }),
  ),
}));

vi.mock("@syntheo/plugin-session", () => ({
  commands: {
    createSession: mocks.createSession,
    softDeleteSession: mocks.softDeleteSession,
    restoreDeletedSession: mocks.restoreDeletedSession,
    addSessionParticipant: mocks.addSessionParticipant,
    removeSessionParticipant: mocks.removeSessionParticipant,
    persistChatSessionProposal: mocks.persistChatSessionProposal,
    setSessionProposalStatus: mocks.setSessionProposalStatus,
  },
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    deleteSessionFolder: vi.fn(() =>
      Promise.resolve({ status: "ok", data: null }),
    ),
    attachmentList: mocks.attachmentList,
  },
}));

vi.mock("~/db", () => ({
  executeTransaction: mocks.executeTransaction,
  liveQueryClient: { execute: mocks.execute },
}));

import {
  applySessionProposal,
  declineSessionProposal,
  deleteEnhancedNote,
  isSessionDeleted,
  isSessionEmpty,
  restoreDeletedSession,
  softDeleteSession,
  updateEnhancedNoteContent,
  updateSession,
} from "./queries";

type SqlStatement = { sql: string; params: unknown[] };

// Reads the persisted note metadata back out of a transaction without
// pinning statement counts or positions.
function readWrittenMetadata(statements: SqlStatement[]): unknown {
  const metadataWrite = statements.find((statement) =>
    statement.sql.includes("generation_metadata_json = ?"),
  );
  if (!metadataWrite) {
    throw new Error("expected a generation_metadata_json write");
  }
  return JSON.parse(metadataWrite.params[0] as string);
}

// Mémo ProseMirror fait de titres de niveau 2.
function headingDoc(...titles: string[]): string {
  return JSON.stringify({
    type: "doc",
    content: titles.map((text) => ({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text }],
    })),
  });
}

function firstTransaction(): SqlStatement[] {
  return mocks.executeTransaction.mock.calls[0][0] as SqlStatement[];
}

function writesDocument(statements: SqlStatement[]): boolean {
  return statements.some((statement) =>
    statement.sql.includes("INSERT INTO session_documents"),
  );
}

function writesMetadata(statements: SqlStatement[]): boolean {
  return statements.some((statement) =>
    statement.sql.includes("generation_metadata_json"),
  );
}

describe("session SQLite operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mocks.softDeleteSession.mockResolvedValue({
      status: "ok",
      data: { id: "session-1", title: "Planning" },
    });
    mocks.restoreDeletedSession.mockResolvedValue({
      status: "ok",
      data: "restored",
    });
  });

  it("commits title and raw note changes in one ordered transaction", async () => {
    mocks.executeTransaction.mockResolvedValueOnce([1, 1]);
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({
          headings: { key: "", updatedAt: "2026-10-01T00:00:00.000Z" },
        }),
        updated_at: "2026-10-01T00:00:00.000Z",
      },
    ]);

    await updateSession("session-1", {
      title: "Updated title",
      raw_md: '{"type":"doc"}',
    });

    const statements = firstTransaction();
    expect(statements).toHaveLength(2);
    expect(statements[0].sql).toContain("UPDATE sessions");
    expect(statements[0].params).toContain("Updated title");
    expect(statements[1].sql).toContain("session_documents");
    expect(statements[1].params).toContain('{"type":"doc"}');
  });

  it("persists a note lock flag on the session row", async () => {
    await updateSession("session-1", { locked: true });

    const statements = firstTransaction();
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain("locked = ?");
    expect(statements[0].params).toContain(1);
  });

  it("stores a memo template without clearing it on later edits", async () => {
    await updateSession("session-1", {
      raw_md: '{"type":"doc"}',
      raw_template_id: "template-1",
    });

    const templateStatement = mocks.executeTransaction.mock.calls[0][0][0];
    expect(templateStatement.sql).toContain(
      "template_id = excluded.template_id",
    );
    expect(templateStatement.params).toContain("template-1");

    mocks.executeTransaction.mockClear();
    await updateSession("session-1", { raw_md: '{"type":"doc"}' });

    const editStatement = mocks.executeTransaction.mock.calls[0][0][0];
    expect(editStatement.sql).not.toContain(
      "template_id = excluded.template_id",
    );
  });

  it("stores an applied template snapshot alongside other note metadata", async () => {
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({
          appliedTemplate: {
            templateId: "template-old",
            sections: [{ title: "Old", description: "" }],
          },
          otherKey: "kept",
        }),
      },
    ]);

    await updateSession("session-1", {
      raw_md: '{"type":"doc"}',
      raw_template_id: "template-1",
      raw_template_snapshot: {
        templateId: "template-1",
        sections: ["Updates"],
      },
    });

    const statements = firstTransaction();
    expect(writesDocument(statements)).toBe(true);
    expect(readWrittenMetadata(statements)).toEqual({
      appliedTemplate: {
        templateId: "template-1",
        sections: ["Updates"],
      },
      otherKey: "kept",
      headings: { key: "", updatedAt: expect.any(String) },
    });
  });

  it("stamps untracked memo headings with the previous write time", async () => {
    const body = headingDoc("Updates");
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({
          appliedTemplate: {
            templateId: "template-1",
            sections: ["Updates"],
          },
        }),
        updated_at: "2026-10-01T00:00:00.000Z",
        body,
        body_format: "prosemirror_json",
      },
    ]);

    await updateSession("session-1", { raw_md: body });

    const statements = firstTransaction();
    const metadata = readWrittenMetadata(statements) as {
      appliedTemplate: unknown;
      headings: { key: string; updatedAt: string };
    };
    expect(metadata.appliedTemplate).toEqual({
      templateId: "template-1",
      sections: ["Updates"],
    });
    expect(metadata.headings).toEqual({
      key: "Updates",
      updatedAt: "2026-10-01T00:00:00.000Z",
    });
  });

  it("stamps a real heading edit on a legacy memo with the current time", async () => {
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({ otherKey: "kept" }),
        updated_at: "2026-10-01T00:00:00.000Z",
        body: headingDoc("To-dos"),
        body_format: "prosemirror_json",
      },
    ]);

    await updateSession("session-1", {
      raw_md: headingDoc("To do"),
    });

    const statements = firstTransaction();
    const metadata = readWrittenMetadata(statements) as {
      headings: { key: string; updatedAt: string };
    };
    expect(metadata.headings.key).toBe("To do");
    expect(
      Date.parse(metadata.headings.updatedAt) >
        Date.parse("2026-10-01T00:00:00.000Z"),
    ).toBe(true);
  });

  it("compares legacy markdown bodies when stamping headings", async () => {
    const body = headingDoc("Updates");
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({ otherKey: "kept" }),
        updated_at: "2026-10-01T00:00:00.000Z",
        body: "## Updates\n",
        body_format: "markdown",
      },
    ]);

    await updateSession("session-1", { raw_md: body });

    const statements = firstTransaction();
    const metadata = readWrittenMetadata(statements) as {
      headings: { key: string; updatedAt: string };
    };
    expect(metadata.headings).toEqual({
      key: "Updates",
      updatedAt: "2026-10-01T00:00:00.000Z",
    });
  });

  it("restamps memo headings only when they change", async () => {
    const body = headingDoc("Updates", "Next Steps");
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({
          headings: { key: "Updates", updatedAt: "2026-10-01T00:00:00.000Z" },
        }),
        updated_at: "2026-10-01T00:00:00.000Z",
      },
    ]);

    await updateSession("session-1", { raw_md: body });

    const restamp = firstTransaction();
    const metadata = readWrittenMetadata(restamp) as {
      headings: { key: string; updatedAt: string };
    };
    expect(metadata.headings.key).toBe("Updates\nNext Steps");
    expect(
      Date.parse(metadata.headings.updatedAt) >=
        Date.parse("2026-10-01T00:00:00.000Z"),
    ).toBe(true);

    mocks.executeTransaction.mockClear();
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({
          headings: {
            key: "Updates\nNext Steps",
            updatedAt: metadata.headings.updatedAt,
          },
        }),
        updated_at: metadata.headings.updatedAt,
      },
    ]);

    await updateSession("session-1", { raw_md: body });

    const unchanged = firstTransaction();
    expect(writesMetadata(unchanged)).toBe(false);
    expect(writesDocument(unchanged)).toBe(true);
  });

  it("skips heading tracking for unparseable memo bodies", async () => {
    mocks.execute.mockResolvedValueOnce([
      {
        generation_metadata_json: JSON.stringify({ otherKey: "kept" }),
        updated_at: "2026-10-01T00:00:00.000Z",
      },
    ]);

    await updateSession("session-1", { raw_md: "not json" });

    const statements = firstTransaction();
    expect(writesMetadata(statements)).toBe(false);
    expect(writesDocument(statements)).toBe(true);
  });

  it("commits enhanced note content and the derived session title together", async () => {
    mocks.executeTransaction.mockResolvedValueOnce([1, 1]);

    await updateEnhancedNoteContent(
      "enhanced-note-1",
      "session-1",
      '{"type":"doc"}',
      "Edited title",
    );

    const statements = firstTransaction();
    expect(statements).toHaveLength(3);
    expect(statements[0].sql).toContain("UPDATE session_documents");
    expect(statements[0].params).toContain("enhanced-note-1");
    expect(statements[0].params).toContain('{"type":"doc"}');
    expect(statements[1].sql).toContain("DELETE FROM app_settings");
    expect(statements[1].sql).toContain("$.noteId");
    expect(statements[1].sql).toContain("$.body");
    expect(statements[1].params).toEqual([
      "auto_enhance_pending:session-1",
      "enhanced-note-1",
      '{"type":"doc"}',
    ]);
    expect(statements[2].sql).toContain("UPDATE sessions");
    expect(statements[2].params).toContain("session-1");
    expect(statements[2].params).toContain("Edited title");
  });

  it("soft-deletes an enhanced note instead of removing its data", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
    mocks.executeTransaction.mockResolvedValueOnce([1]);

    await deleteEnhancedNote("enhanced-note-1");

    const statements = firstTransaction();
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain("UPDATE session_documents");
    expect(statements[0].sql).toContain("deleted_at IS NULL");
    expect(statements[0].sql).not.toContain("DELETE FROM");
    expect(statements[0].params).toEqual([
      "2026-07-10T12:00:00.000Z",
      "2026-07-10T12:00:00.000Z",
      "enhanced-note-1",
    ]);
  });

  it("tombstones the session and returns its identity", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));

    const deleted = await softDeleteSession("session-1");

    expect(deleted).toEqual({
      session: { id: "session-1", title: "Planning" },
      tombstone: "2026-07-10T12:00:00.000Z",
      deletedAt: Date.parse("2026-07-10T12:00:00.000Z"),
    });
  });

  it("does not register a deletion when another window won the tombstone", async () => {
    mocks.softDeleteSession.mockResolvedValueOnce({ status: "ok", data: null });

    await expect(softDeleteSession("session-1")).resolves.toBeNull();
  });

  it("reports whether a session has been deleted", async () => {
    mocks.execute
      .mockResolvedValueOnce([{ id: "session-1" }])
      .mockResolvedValueOnce([]);

    await expect(isSessionDeleted("session-1")).resolves.toBe(false);
    await expect(isSessionDeleted("session-1")).resolves.toBe(true);
  });

  it("waits for an in-flight soft delete before checking the session", async () => {
    let finishDelete = () => {};
    const deleteWrite = new Promise<void>((resolve) => {
      finishDelete = resolve;
    });
    trackPendingSoftDelete("pending-session", deleteWrite);

    const deleted = isSessionDeleted("pending-session");
    await Promise.resolve();
    expect(mocks.execute).not.toHaveBeenCalled();

    mocks.execute.mockResolvedValueOnce([]);
    finishDelete();
    await expect(deleted).resolves.toBe(true);
  });

  it("recognizes a blank SQLite session", async () => {
    mocks.execute.mockResolvedValueOnce([
      {
        title: "",
        note_body: JSON.stringify({
          type: "doc",
          content: [{ type: "paragraph" }],
        }),
        note_body_format: "prosemirror_json",
        transcript_count: 0,
        enhanced_note_count: 0,
        meeting_chat_count: 0,
        manual_participant_count: 0,
        tag_count: 0,
      },
    ]);

    await expect(isSessionEmpty("session-1")).resolves.toBe(true);
  });

  it.each([
    ["title", { title: "Named note" }],
    ["note body", { note_body: "Written content" }],
    ["transcript", { transcript_count: 1 }],
    ["enhanced note", { enhanced_note_count: 1 }],
    ["captured meeting chat", { meeting_chat_count: 1 }],
    ["manual participant", { manual_participant_count: 1 }],
    ["tag", { tag_count: 1 }],
  ])("keeps a session with %s data", async (_label, overrides) => {
    mocks.execute.mockResolvedValueOnce([
      {
        title: "",
        note_body: "",
        note_body_format: "prosemirror_json",
        transcript_count: 0,
        enhanced_note_count: 0,
        meeting_chat_count: 0,
        manual_participant_count: 0,
        tag_count: 0,
        ...overrides,
      },
    ]);

    await expect(isSessionEmpty("session-1")).resolves.toBe(false);
  });

  it("retries a restore until the session is deleted and throws if it never is", async () => {
    vi.useFakeTimers();
    const deleted = {
      session: { id: "session-1", title: "Planning" },
      tombstone: "2026-07-10T12:00:00.000Z",
      deletedAt: 1,
    };

    mocks.restoreDeletedSession
      .mockResolvedValueOnce({ status: "ok", data: "not_deleted" })
      .mockResolvedValueOnce({ status: "ok", data: "restored" });

    const restored = restoreDeletedSession(deleted);
    await vi.advanceTimersByTimeAsync(100);
    await expect(restored).resolves.toBeUndefined();

    mocks.restoreDeletedSession.mockResolvedValue({
      status: "ok",
      data: "not_deleted",
    });
    const stuck = restoreDeletedSession(deleted);
    const stuckExpectation = expect(stuck).rejects.toThrow(
      "Session session-1 was never soft-deleted",
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await stuckExpectation;
  });

  it("applies a pending summary proposal and marks it applied", async () => {
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: "proposal-1",
          session_id: "session-1",
          kind: "summary_replace",
          target_id: "summary-1",
          base_updated_at: "2026-08-26T00:00:00Z",
          current_markdown: "Current",
          proposed_markdown: "Proposed",
          status: "pending",
          source: "cli",
          created_at: "2026-08-26T00:00:00Z",
          updated_at: "2026-08-26T00:00:00Z",
        },
      ])
      .mockResolvedValueOnce([{ updated_at: "2026-08-26T00:00:00Z" }]);

    await applySessionProposal("proposal-1");

    const writes = mocks.executeTransaction.mock.calls.map(
      (call) => call[0] as Array<{ sql: string; params: unknown[] }>,
    );
    expect(writes[0][0].sql).toContain("UPDATE session_documents");
    expect(mocks.setSessionProposalStatus).toHaveBeenCalledWith({
      proposal_id: "proposal-1",
      status: "applied",
    });
  });

  it("rejects a stale proposal instead of writing the meeting", async () => {
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: "proposal-1",
          session_id: "session-1",
          kind: "memo_replace",
          target_id: "session-1",
          base_updated_at: "2026-08-26T00:00:00Z",
          current_markdown: "Current",
          proposed_markdown: "Proposed",
          status: "pending",
          source: "mcp",
          created_at: "2026-08-26T00:00:00Z",
          updated_at: "2026-08-26T00:00:00Z",
        },
      ])
      .mockResolvedValueOnce([{ updated_at: "2026-08-26T01:00:00Z" }]);

    await expect(applySessionProposal("proposal-1")).rejects.toThrow(
      "This proposal is stale. The meeting changed after it was created.",
    );
    expect(mocks.executeTransaction).not.toHaveBeenCalled();
    expect(mocks.setSessionProposalStatus).not.toHaveBeenCalled();
  });

  it("declines only pending proposals", async () => {
    mocks.execute.mockResolvedValueOnce([
      {
        id: "proposal-1",
        session_id: "session-1",
        kind: "summary_replace",
        target_id: "summary-1",
        base_updated_at: "2026-08-26T00:00:00Z",
        current_markdown: "Current",
        proposed_markdown: "Proposed",
        status: "pending",
        source: "cli",
        created_at: "2026-08-26T00:00:00Z",
        updated_at: "2026-08-26T00:00:00Z",
      },
    ]);

    await declineSessionProposal("proposal-1");

    expect(mocks.setSessionProposalStatus).toHaveBeenCalledWith({
      proposal_id: "proposal-1",
      status: "declined",
    });
  });
});

// Application d'une proposition qui contient des images jointes (issue 800) :
// seuls la base et les commandes Tauri sont simulées ; la conversion Markdown
// vers ProseMirror et le rapprochement sont les vrais.
describe("applySessionProposal with attached images", () => {
  type ImageAttrs = Record<string, unknown>;

  function imageNode(attrs: ImageAttrs) {
    return { type: "image", attrs };
  }

  function bodyWith(...images: ImageAttrs[]): string {
    return JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Avant" }] },
        ...images.map(imageNode),
      ],
    });
  }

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
        extension: "png",
        modifiedAt: "2026-08-26T00:00:00Z",
      })),
    });
  }

  // Corps ProseMirror écrit en base, quelle que soit la requête qui le porte.
  function writtenDoc(): { type: string; content?: unknown[] } {
    for (const call of mocks.executeTransaction.mock.calls) {
      for (const statement of call[0]) {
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

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockReset();
    mocks.attachmentList.mockReset();
    knownAttachments();
  });

  it("keeps an attachment:// image of a known attachment, with its width", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed:
        '## Décisions\n\n![Tableau](attachment://capture%201.png "char-editor-width=60")',
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");

    const [image] = writtenImages();
    expect(image).toMatchObject({
      attachmentId: "capture 1.png",
      alt: "Tableau",
      editorWidth: 60,
    });
    expect(image).not.toHaveProperty("src");
    expect(image).not.toHaveProperty("path");
    expect(mocks.setSessionProposalStatus).toHaveBeenCalledWith({
      proposal_id: "proposal-1",
      status: "applied",
    });
  });

  it("matches the chat form, an image without address, to the note image", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed: 'Après\n\n![Tableau]( "char-editor-width=60")',
      body: bodyWith({
        attachmentId: "capture 1.png",
        alt: "Tableau",
        editorWidth: 60,
      }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 60,
      }),
    ]);
  });

  it("takes the width back from the note when the Markdown has none (CLI, MCP)", async () => {
    knownAttachments("capture 1.png", "schéma (v2).png");
    mockProposal({
      proposed: "![Tableau](attachment://capture%201.png)\n\n![](<>)",
      body: bodyWith(
        { attachmentId: "capture 1.png", alt: "Tableau", editorWidth: 45 },
        { attachmentId: "schéma (v2).png", alt: "", editorWidth: 30 },
      ),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 45,
      }),
      expect.objectContaining({
        attachmentId: "schéma (v2).png",
        editorWidth: 30,
      }),
    ]);
  });

  it("keeps the explicit identifier when two images share an alt text", async () => {
    knownAttachments("a.png", "b.png");
    const body = bodyWith(
      { attachmentId: "a.png", alt: "" },
      { attachmentId: "b.png", alt: "" },
    );
    mockProposal({ proposed: "Après\n\n![](attachment://b.png)", body });

    await applySessionProposal("proposal-1");
    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "b.png",
    ]);

    vi.clearAllMocks();
    mocks.execute.mockReset();
    mockProposal({
      proposed: "![](attachment://b.png)\n\n![](attachment://a.png)",
      body,
    });
    await applySessionProposal("proposal-1");
    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "b.png",
      "a.png",
    ]);
  });

  it("matches images without identifier in the order of the note", async () => {
    knownAttachments("a.png", "b.png");
    mockProposal({
      proposed: "Après\n\n![]()",
      body: bodyWith(
        { attachmentId: "a.png", alt: "" },
        { attachmentId: "b.png", alt: "" },
      ),
    });

    await applySessionProposal("proposal-1");

    // Sans identifiant, l'ordre de la note fait foi : la première image.
    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "a.png",
    ]);
  });

  it("keeps both identifiers when a proposal only reorders images", async () => {
    knownAttachments("a.png", "b.png");
    mockProposal({
      proposed: "![Beta]()\n\n![Alpha]()",
      body: bodyWith(
        { attachmentId: "a.png", alt: "Alpha" },
        { attachmentId: "b.png", alt: "Beta" },
      ),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "b.png",
      "a.png",
    ]);
  });

  it("keeps an image of the memo", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      kind: "memo_replace",
      proposed: "Mémo réécrit\n\n![Tableau](attachment://capture%201.png)",
      body: bodyWith({
        attachmentId: "capture 1.png",
        alt: "Tableau",
        editorWidth: 50,
      }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 50,
      }),
    ]);
  });

  it("keeps an image already in the note when the attachment list fails", async () => {
    mocks.attachmentList.mockResolvedValue({ status: "error", error: "io" });
    mockProposal({
      proposed: "![Tableau](attachment://capture%201.png)",
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");
    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);

    vi.clearAllMocks();
    mocks.execute.mockReset();
    mocks.attachmentList.mockRejectedValue(new Error("plugin unavailable"));
    mockProposal({
      proposed: "![Tableau](attachment://capture%201.png)",
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });
    await applySessionProposal("proposal-1");
    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);
  });

  it("keeps an attachment of the session that the note does not show yet", async () => {
    knownAttachments("capture 2.png");
    mockProposal({
      proposed: "![Plan](attachment://capture%202.png)",
      body: bodyWith(),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 2.png" }),
    ]);
  });

  it("still reduces unknown, remote and escaping images to their alt text", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed: [
        "![Inconnue](attachment://autre.png)",
        "![Distante](https://exemple.test/a.png)",
        "![Secret](attachment://..%2F..%2Fsecret)",
        "![Locale](file:///tmp/a.png)",
      ].join("\n\n"),
      body: bodyWith(),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([]);
    const text = writtenText();
    for (const alt of ["Inconnue", "Distante", "Secret", "Locale"]) {
      expect(text).toContain(alt);
    }
    expect(text).not.toContain("exemple.test");
    expect(text).not.toContain("secret)");
  });

  it("removes an image that the proposal leaves out", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed: "## Décisions\n\n- Livrer lundi",
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([]);
  });

  it("keeps a shared attachment shared", async () => {
    mockProposal({
      proposed: "![Logo](attachment://logo.png)",
      body: bodyWith({ sharedAttachmentId: "logo.png", alt: "Logo" }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        sharedAttachmentId: "logo.png",
        attachmentId: null,
      }),
    ]);
  });
});
