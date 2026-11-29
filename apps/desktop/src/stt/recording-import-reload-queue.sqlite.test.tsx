import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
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

import type { TranscriptionSession } from "@syntheo/plugin-transcription";

import { serializeBatchResumeContext } from "./batch-resume-context";

// Issue 817, suite : file d'attente et cas limites de l'adoption d'une tâche
// d'import d'agent après un rechargement de l'interface. Même montage que
// recording-import-reload.sqlite.test.tsx (vraie base SQLite issue des
// migrations ; base, liste du natif, transcription et synthèse simulées),
// avec en plus une réunion lue dans la base, des écritures qu'on peut faire
// échouer et l'arrêt d'une transcription par l'utilisateur.

const { DatabaseSync } = createRequire(import.meta.url)(
  "node:sqlite",
) as typeof import("node:sqlite");
type SqlParams = import("node:sqlite").SQLInputValue[];

const mocks = vi.hoisted(() => ({
  database: null as null | import("node:sqlite").DatabaseSync,
  sessions: [] as TranscriptionSession[],
  recovered: new Set<string>(),
  listingGate: null as null | Promise<void>,
  listingError: null as null | Error,
  // Lecture ou écriture à faire échouer (vrai : l'appel lève une erreur).
  failQuery: null as null | ((sql: string) => boolean),
  failWrite: null as null | ((sql: string, params: unknown[]) => boolean),
  // Message de l'erreur levée : « disk I/O error » n'est pas un verrou et
  // n'est pas retenté par retryDatabaseLock ; « database is locked » l'est.
  failMessage: "disk I/O error",
  runBatch: vi.fn(),
  enhanceAndWait: vi.fn(),
  queueAutoEnhance: vi.fn(),
  audioImport: vi.fn(),
  openRecordingImport: vi.fn(),
  toastError: vi.fn(),
}));

function query(sql: string, params: unknown[] = []) {
  return mocks.database!.prepare(sql).all(...(params as SqlParams));
}

vi.mock("~/db", () => ({
  executeTransaction: async (
    statements: Array<{
      sql: string;
      params: unknown[];
      expectedRowsAffected?: number;
    }>,
  ) => {
    if (statements.some(({ sql, params }) => mocks.failWrite?.(sql, params))) {
      throw new Error(mocks.failMessage);
    }
    const database = mocks.database!;
    database.exec("BEGIN");
    try {
      const changes = statements.map(
        ({ sql, params, expectedRowsAffected }) => {
          const { changes } = database
            .prepare(sql)
            .run(...(params as SqlParams));
          if (
            expectedRowsAffected !== undefined &&
            changes !== expectedRowsAffected
          ) {
            throw new Error("unexpected rows affected");
          }
          return changes;
        },
      );
      database.exec("COMMIT");
      return changes;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  },
  liveQueryClient: {
    execute: async (sql: string, params: unknown[] = []) => {
      if (mocks.failQuery?.(sql)) throw new Error(mocks.failMessage);
      return query(sql, params);
    },
  },
  useLiveQuery: () => ({ data: undefined }),
}));
vi.mock("@syntheo/plugin-settings", () => ({
  commands: { vaultBase: async () => ({ status: "ok", data: "/vault" }) },
}));
vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: { audioImport: mocks.audioImport },
}));
vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    openRecordingImport: mocks.openRecordingImport,
    discardAudioUpload: vi.fn(),
  },
}));
vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { error: mocks.toastError, warning: vi.fn() },
}));
vi.mock("~/store/zustand/tabs", () => ({
  useTabs: { getState: () => ({ openNew: () => {} }) },
}));
vi.mock("~/store/zustand/listener/general-batch", () => ({
  acknowledgeCompletedBatch: async () => {},
  recoverRunningBatchSessions: async (
    _get: unknown,
    onResumable: (sessions: TranscriptionSession[]) => void,
  ) => {
    await (mocks.listingGate ?? Promise.resolve());
    if (mocks.listingError) throw mocks.listingError;
    const sessions = mocks.sessions.filter(
      (session) => !mocks.recovered.has(session.session_id),
    );
    sessions.forEach((session) => mocks.recovered.add(session.session_id));
    if (sessions.length > 0) onResumable(sessions);
    return () => {};
  },
}));
vi.mock("~/store/zustand/listener/instance", () => ({
  listenerStore: {
    getState: () => ({ handleBatchFailed: () => {}, batch: {} }),
  },
}));
vi.mock("~/settings/queries", () => ({ useSettingsReady: () => true }));
vi.mock("~/settings/providers", () => ({
  useAiProvidersState: () => ({ isReady: true }),
}));
// Comme le vrai useSession : une réunion supprimée (deleted_at) est nulle.
vi.mock("~/session/queries", () => ({
  useSession: (id: string) =>
    (query(
      "SELECT id, title FROM sessions WHERE id = ? AND deleted_at IS NULL",
      [id],
    )[0] ?? null) as null | { id: string; title: string },
}));
vi.mock("~/stt/useSTTConnection", () => ({
  useSTTConnection: () => ({ isLoading: false }),
}));
vi.mock("~/stt/useRunBatch", () => ({
  useRunBatch:
    (sessionId: string) =>
    (...args: unknown[]) =>
      mocks.runBatch(sessionId, ...args),
  isStoppedTranscriptionError: (error: unknown) =>
    error instanceof Error && error.message === "Transcription stopped.",
}));
vi.mock("~/services/enhancer", () => ({
  getEnhancerService: () => ({
    enhanceAndWait: mocks.enhanceAndWait,
    queueAutoEnhanceIfSummaryEmpty: mocks.queueAutoEnhance,
  }),
}));

const MIGRATIONS = resolve(process.cwd(), "../../crates/db-app/migrations");
let schema = "";
let client: QueryClient | null = null;

function nativeSession(
  sessionId: string,
  resumeContext = serializeBatchResumeContext({ promotion: "whole_session" }),
): TranscriptionSession {
  return {
    session_id: sessionId,
    file_path: "",
    provider: "realtime",
    model: "nvidia-streaming",
    started_at_ms: 0,
    resume_context: resumeContext,
    completed: false,
  };
}

/** Un battement du chargement précédent enregistre le worker, qui garde son
 * identifiant après le rechargement. */
async function previousWorker() {
  const { recordingImportHeartbeat } = await import("./recording-import");
  await recordingImportHeartbeat();
  return String(query("SELECT id FROM local_recording_import_worker")[0]?.id);
}

function insertJob(
  id: string,
  meetingId: string,
  status: string,
  workerId: string | null,
  ageSeconds: number,
) {
  mocks.database!.exec(
    `INSERT INTO sessions (id, owner_user_id, title, metadata_json)
     VALUES ('${meetingId}', 'user-1', 'Point Atelier Brun', '{}')`,
  );
  mocks
    .database!.prepare(
      `INSERT INTO local_recording_import_jobs
       (id, meeting_id, file_path, processing_status, worker_id, updated_at)
     VALUES (?, ?, '/recordings/point.wav', ?, ?, unixepoch() - ?)`,
    )
    .run(id, meetingId, status, workerId, ageSeconds);
}

async function reload() {
  vi.resetModules();
  const { BatchTranscriptionRecovery } =
    await import("./batch-transcription-recovery");
  const { RecordingImportWorker } = await import("./recording-import");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <BatchTranscriptionRecovery />
      <RecordingImportWorker />
    </QueryClientProvider>,
  );
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function status(id: string) {
  return query(
    "SELECT processing_status FROM local_recording_import_jobs WHERE id = ?",
    [id],
  )[0]?.processing_status;
}

function failure(meetingId: string) {
  const metadata = JSON.parse(
    String(
      query("SELECT metadata_json FROM sessions WHERE id = ?", [meetingId])[0]
        ?.metadata_json,
    ),
  ) as { transcription_failure?: { code: string; message: string } };
  return metadata.transcription_failure;
}

function summariesOf(meetingId: string) {
  return [
    ...mocks.enhanceAndWait.mock.calls,
    ...mocks.queueAutoEnhance.mock.calls,
  ].filter(([id]) => id === meetingId).length;
}

function deferred() {
  let settle!: (error?: Error) => void;
  const promise = new Promise<void>((done, reject) => {
    settle = (error) => (error ? reject(error) : done());
  });
  return { promise, settle };
}

const INTERRUPTED = {
  code: "agent_import",
  message: "agent import interrupted",
};

describe("agent import queue after the interface reloads", () => {
  beforeAll(() => {
    schema = readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => readFileSync(resolve(MIGRATIONS, name), "utf8"))
      .join("\n");
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const database = new DatabaseSync(":memory:");
    database.exec(schema);
    mocks.database = database;
    mocks.sessions = [];
    mocks.recovered.clear();
    mocks.listingGate = null;
    mocks.listingError = null;
    mocks.failQuery = null;
    mocks.failWrite = null;
    mocks.failMessage = "disk I/O error";
    mocks.runBatch.mockResolvedValue(undefined);
    mocks.enhanceAndWait.mockResolvedValue("done");
    mocks.queueAutoEnhance.mockResolvedValue({ type: "queued" });
    mocks.audioImport.mockResolvedValue({
      status: "ok",
      data: "/recordings/suite.wav",
    });
    mocks.openRecordingImport.mockResolvedValue({
      status: "ok",
      data: "upload-1",
    });
  });

  afterEach(() => {
    cleanup();
    client?.clear();
    client = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetAllMocks();
    mocks.database?.close();
    mocks.database = null;
  });

  // Point 1 : la réunion de la tâche abandonnée a été supprimée, la tâche ne
  // peut pas être portée et ne doit pas retenir la file jusqu'à sa péremption.
  it("takes the queued job at once when the abandoned job's meeting was deleted", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    insertJob("job-2", "meeting-2", "queued", null, 0);
    mocks.database!.exec(
      "UPDATE sessions SET deleted_at = '2026-11-29T10:00:00Z' WHERE id = 'meeting-1'",
    );

    await reload();
    await wait(3000);

    expect(mocks.audioImport).toHaveBeenCalledWith(
      "meeting-2",
      "/recordings/point.wav",
    );
    expect(status("job-2")).toBe("done");
    expect(summariesOf("meeting-2")).toBe(1);
  });

  it("takes the queued job once the adopted job is done", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    insertJob("job-2", "meeting-2", "queued", null, 0);
    mocks.sessions = [nativeSession("meeting-1")];
    const resumed = deferred();
    mocks.runBatch.mockImplementation((sessionId: string) =>
      sessionId === "meeting-1" ? resumed.promise : Promise.resolve(),
    );

    await reload();
    await wait(3000);
    expect(status("job-1")).toBe("transcribing");
    expect(mocks.audioImport).not.toHaveBeenCalled();

    resumed.settle();
    await wait(5000);

    expect(status("job-1")).toBe("done");
    expect(status("job-2")).toBe("done");
    expect(summariesOf("meeting-1")).toBe(1);
    expect(summariesOf("meeting-2")).toBe(1);
  });

  // Point 2a : la première prise de la tâche échoue (erreur d'écriture qui
  // n'est pas un verrou, donc sans nouvel essai immédiat) ; elle est quand
  // même adoptée ensuite, et sa synthèse lancée par le worker.
  it("adopts the job after a failed first take", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    mocks.sessions = [nativeSession("meeting-1")];
    let takes = 0;
    mocks.failQuery = (sql) =>
      sql.includes("RETURNING processing_status") && ++takes === 1;

    await reload();
    // Deux pas : act() rend le nouvel essai (état React) à la fin du premier.
    await wait(3000);
    await wait(3000);

    expect(takes).toBe(2);
    expect(status("job-1")).toBe("done");
    expect(mocks.enhanceAndWait).toHaveBeenCalledTimes(1);
    expect(summariesOf("meeting-1")).toBe(1);
  });

  // Point 2b : base verrouillée une fois sur chacun des deux UPDATE de prise
  // (prise en file, puis adoption). retryDatabaseLock les retente aussitôt :
  // la tâche est adoptée avant le nouvel essai de prise (TAKE_RETRY_MS), sans
  // passer par l'échec de prise.
  it("adopts the job within the lock retries when each take is locked once", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    mocks.sessions = [nativeSession("meeting-1")];
    mocks.failMessage = "database is locked";
    let claims = 0;
    let holds = 0;
    mocks.failQuery = (sql) =>
      (sql.includes("RETURNING id") && ++claims === 1) ||
      (sql.includes("RETURNING processing_status") && ++holds === 1);

    await reload();
    // Moins que TAKE_RETRY_MS (2000 ms) : seuls les nouveaux essais sur
    // verrou (100 ms chacun) peuvent mener la prise à son terme.
    await wait(1500);

    expect(claims).toBe(2);
    expect(holds).toBe(2);
    expect(status("job-1")).toBe("done");
    expect(summariesOf("meeting-1")).toBe(1);
    expect(console.error).not.toHaveBeenCalledWith(
      "[recording-import] failed to take job",
      expect.anything(),
    );
  });

  it("fails at once when the native listing fails", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    mocks.listingError = new Error("plugin unavailable");

    await reload();
    await wait(3000);

    expect(status("job-1")).toBe("failed");
    expect(failure("meeting-1")).toEqual(INTERRUPTED);
    expect(summariesOf("meeting-1")).toBe(0);
  });

  it("fails after the listing delay when the native listing never comes", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    mocks.listingGate = new Promise<void>(() => {});

    await reload();
    await wait(55_000);
    expect(status("job-1")).toBe("transcribing");
    await wait(10_000);

    expect(status("job-1")).toBe("failed");
    expect(failure("meeting-1")).toEqual(INTERRUPTED);
  });

  it("fails at once when the resume context is invalid", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    mocks.sessions = [nativeSession("meeting-1", "{not json")];

    await reload();
    await wait(3000);

    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(status("job-1")).toBe("failed");
    expect(failure("meeting-1")).toEqual(INTERRUPTED);
  });

  // La reprise ignore l'arrêt (pas d'avis) ; le worker, lui, échoue la tâche
  // une fois, avec la raison dans la note.
  it("fails once without a toast when the user stops the resume of an adopted job", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "transcribing", workerId, 5);
    mocks.sessions = [nativeSession("meeting-1")];
    const resumed = deferred();
    mocks.runBatch.mockReturnValue(resumed.promise);

    await reload();
    await wait(3000);
    resumed.settle(new Error("Transcription stopped."));
    await wait(3000);

    expect(status("job-1")).toBe("failed");
    expect(failure("meeting-1")).toEqual({
      code: "agent_import",
      message: "Transcription stopped.",
    });
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(summariesOf("meeting-1")).toBe(0);
  });

  // Une tâche menée par ce chargement dont l'écriture finale échoue reste en
  // cours : elle n'est ni reprise (seconde synthèse) ni laissée en tête.
  it("neither takes again nor waits on a job whose final write failed", async () => {
    const workerId = await previousWorker();
    insertJob("job-1", "meeting-1", "summarizing", workerId, 5);
    insertJob("job-2", "meeting-2", "queued", null, 0);
    mocks.failWrite = (sql, params) =>
      sql.includes("SET processing_status = ?") &&
      params[3] === "job-1" &&
      (params[0] === "done" || params[0] === "failed");

    await reload();
    await wait(8000);

    expect(status("job-1")).toBe("summarizing");
    expect(summariesOf("meeting-1")).toBe(1);
    expect(status("job-2")).toBe("done");
    expect(summariesOf("meeting-2")).toBe(1);
  });
});
