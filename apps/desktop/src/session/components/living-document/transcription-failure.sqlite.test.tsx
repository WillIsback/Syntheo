import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { TranscriptionFailureNotice } from "./transcription-failure";

import {
  AGENT_IMPORT_FAILED_CODE,
  clearTranscriptionFailure,
  recordTranscriptionFailure,
} from "~/session/transcription-failure";
import { NoSpeechDetectedError } from "~/stt/no-speech-error";
import { TranscriptionKeyMissingError } from "~/stt/transcription-key";

// Issue 559 : un import sans parole laissait la note vierge en « Préparer »,
// avant comme après la relance. L'échec est gardé dans la note, sur une vraie
// base SQLite construite à partir des migrations.

const { DatabaseSync } = createRequire(import.meta.url)(
  "node:sqlite",
) as typeof import("node:sqlite");
type SqlParams = import("node:sqlite").SQLInputValue[];

const mocks = vi.hoisted(() => ({
  database: null as null | import("node:sqlite").DatabaseSync,
  listeners: new Set<() => void>(),
  clearBatchSession: vi.fn(),
  deleteSession: vi.fn(),
  openServerWizard: vi.fn(),
}));

function query(sql: string, params: unknown[] = []) {
  return mocks.database!.prepare(sql).all(...(params as SqlParams));
}

vi.mock("~/db", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    executeTransaction: async (
      statements: Array<{ sql: string; params: unknown[] }>,
    ) => {
      try {
        return statements.map(
          ({ sql, params }) =>
            mocks.database!.prepare(sql).run(...(params as SqlParams)).changes,
        );
      } finally {
        mocks.listeners.forEach((listener) => listener());
      }
    },
    useLiveQuery: (options: {
      sql: string;
      params?: unknown[];
      enabled?: boolean;
      mapRows?: (rows: Array<Record<string, unknown>>) => unknown;
    }) => {
      const [, refresh] = React.useReducer((count: number) => count + 1, 0);
      React.useEffect(() => {
        mocks.listeners.add(refresh);
        return () => {
          mocks.listeners.delete(refresh);
        };
      }, []);
      if (options.enabled === false) return { data: undefined };
      const rows = query(options.sql, options.params) as Array<
        Record<string, unknown>
      >;
      return { data: options.mapRows ? options.mapRows(rows) : rows };
    },
  };
});

// L'état du listener est en mémoire : vide, comme après une relance.
vi.mock("~/stt/contexts", () => ({
  useListener: (selector: (state: unknown) => unknown) =>
    selector({ batch: {}, clearBatchSession: mocks.clearBatchSession }),
}));

// La suppression d'une note (annulation, fenêtres) est testée à part.
vi.mock("~/session/hooks/useDeleteSession", () => ({
  useDeleteSession: () => mocks.deleteSession,
}));
vi.mock("~/settings/ai/wizard/open", () => ({
  openServerWizard: mocks.openServerWizard,
}));
vi.mock("~/session/queries", () => ({
  useSessionSummary: () => ({ title: "Agent import" }),
}));

const MIGRATIONS = resolve(process.cwd(), "../../crates/db-app/migrations");
let schema = "";

function storedMetadata() {
  return query("SELECT metadata_json FROM sessions WHERE id = 'session-1'")[0]
    ?.metadata_json;
}

describe("TranscriptionFailureNotice", () => {
  beforeAll(() => {
    schema = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => readFileSync(resolve(MIGRATIONS, name), "utf8"))
      .join("\n");
  });

  beforeEach(() => {
    const database = new DatabaseSync(":memory:");
    database.exec(schema);
    database.exec(
      `INSERT INTO sessions (id, owner_user_id, title, metadata_json)
       VALUES ('session-1', 'user-1', 'Import', '{"welcome_note":"kept"}')`,
    );
    mocks.database = database;
    mocks.clearBatchSession.mockReset();
    mocks.deleteSession.mockReset();
  });

  afterEach(() => {
    cleanup();
    mocks.database?.close();
    mocks.database = null;
  });

  it("still shows a no-speech failure after a relaunch, until dismissed", async () => {
    await recordTranscriptionFailure("session-1", new NoSpeechDetectedError());

    // Relance : nouvel affichage, état du listener vide.
    const first = render(<TranscriptionFailureNotice sessionId="session-1" />);
    first.unmount();
    render(<TranscriptionFailureNotice sessionId="session-1" />);

    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain("The audio transcription failed.");
    expect(notice.textContent).toContain(
      "No speech was detected in the audio.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(mocks.clearBatchSession).toHaveBeenCalledWith("session-1");

    // Effacé durablement, sans toucher au reste des métadonnées.
    cleanup();
    render(<TranscriptionFailureNotice sessionId="session-1" />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(JSON.parse(String(storedMetadata()))).toEqual({
      welcome_note: "kept",
    });
  });

  it("keeps the provider message for other failures", async () => {
    await recordTranscriptionFailure("session-1", new Error("Quota exceeded"));
    render(<TranscriptionFailureNotice sessionId="session-1" />);
    expect(screen.getByRole("alert").textContent).toContain("Quota exceeded");
  });

  // Passe QA 0.8.1-1 (issues 714 et 654) : le bandeau, après relance,
  // montrait le message brut en anglais.
  it.each([
    [
      "Syntheo couldn't read this file: unsupported audio codec: opus",
      "Opus files (.ogg, .opus, .webm in Opus) are not supported yet",
    ],
    ["recording_too_long", "This recording is longer than 6 hours"],
  ])(
    "translates a refused import (%s), even after a relaunch",
    async (raw, shown) => {
      await recordTranscriptionFailure("session-1", new Error(raw));
      const first = render(
        <TranscriptionFailureNotice sessionId="session-1" />,
      );
      first.unmount();
      render(<TranscriptionFailureNotice sessionId="session-1" />);

      const text = screen.getByRole("alert").textContent ?? "";
      expect(text).toContain(shown);
      expect(text).not.toContain(raw);
    },
  );

  // Issue 794 : un import d'agent en échec laissait une réunion vide, sans
  // explication. L'avis dit ce qui s'est passé et propose de supprimer la note.
  it("shows a failed agent import with its reason and a delete action", async () => {
    await recordTranscriptionFailure(
      "session-1",
      new Error("UnexpectedStatus { status: 500 }"),
      AGENT_IMPORT_FAILED_CODE,
    );
    render(<TranscriptionFailureNotice sessionId="session-1" />);

    const text = screen.getByRole("alert").textContent ?? "";
    expect(text).toContain("The import requested by an agent failed.");
    expect(text).toContain("The server returned an error (500)");
    expect(text).not.toContain("The audio transcription failed.");

    fireEvent.click(screen.getByRole("button", { name: "Delete note" }));
    expect(mocks.deleteSession).toHaveBeenCalledWith("session-1", {
      title: "Agent import",
    });
  });

  // Issue 956 : import d'agent refusé faute de clé (serveur imposé) : la note
  // parle de la clé et propose de la saisir, après une relance aussi.
  it("asks for the key when an agent import is refused without one", async () => {
    await recordTranscriptionFailure(
      "session-1",
      new TranscriptionKeyMissingError(),
      AGENT_IMPORT_FAILED_CODE,
    );
    render(<TranscriptionFailureNotice sessionId="session-1" />);

    const text = screen.getByRole("alert").textContent ?? "";
    expect(text).toContain("The import requested by an agent failed.");
    expect(text).toContain(
      "The transcription server needs a key. Enter it to transcribe.",
    );
    expect(text).not.toContain("can't transcribe a recording afterwards");

    fireEvent.click(screen.getByRole("button", { name: "Enter the key" }));
    expect(mocks.openServerWizard).toHaveBeenCalledWith("stt", { step: "key" });
  });

  it("shows nothing for a note without failure, and clearing it is harmless", async () => {
    await clearTranscriptionFailure("session-1");
    render(<TranscriptionFailureNotice sessionId="session-1" />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(JSON.parse(String(storedMetadata()))).toEqual({
      welcome_note: "kept",
    });
  });
});
