import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { useSyncExternalStore } from "react";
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

// Issue 817 : l'interface est rechargée pendant un import demandé par un
// agent. Le worker garde son identifiant (issue 816) et doit reprendre sa
// tâche selon sa phase au lieu de la laisser au battement, qui la passait en
// échec vers +120 s alors que la transcription reprise était enregistrée.
// Vraie base SQLite construite à partir des migrations ; seules la base, la
// liste du natif, la transcription (runBatch) et la synthèse sont simulées.

const { DatabaseSync } = createRequire(import.meta.url)(
  "node:sqlite",
) as typeof import("node:sqlite");
type SqlParams = import("node:sqlite").SQLInputValue[];

const mocks = vi.hoisted(() => ({
  database: null as null | import("node:sqlite").DatabaseSync,
  sessions: [] as TranscriptionSession[],
  // Sessions déjà prises par une reprise (get().batch[id] côté natif).
  recovered: new Set<string>(),
  meetingFound: true,
  listingGate: null as null | Promise<void>,
  runBatch: vi.fn(),
  enhanceAndWait: vi.fn(),
  queueAutoEnhance: vi.fn(),
  toastError: vi.fn(),
}));
// Disponibilité du modèle de synthèse, modifiable pendant le test.
const llm = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let ready = true;
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ready: () => ready,
    set: (value: boolean) => {
      ready = value;
      listeners.forEach((listener) => listener());
    },
  };
});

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
    execute: async (sql: string, params: unknown[] = []) => query(sql, params),
  },
  useLiveQuery: () => ({ data: undefined }),
}));
vi.mock("@syntheo/plugin-settings", () => ({
  commands: { vaultBase: async () => ({ status: "ok", data: "/vault" }) },
}));
vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: { audioImport: vi.fn() },
}));
vi.mock("@syntheo/plugin-transcription", () => ({
  commands: { openRecordingImport: vi.fn(), discardAudioUpload: vi.fn() },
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
    // Comme le vrai : la liste du natif arrive plus tard, et une session
    // déjà prise n'y figure plus.
    await (mocks.listingGate ?? Promise.resolve());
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
  useAiProvidersState: (kind: string) => {
    const ready = useSyncExternalStore(llm.subscribe, llm.ready);
    return { isReady: kind === "llm" ? ready : true };
  },
}));
vi.mock("~/session/queries", () => ({
  useSession: (id: string) =>
    mocks.meetingFound ? { id, title: "Point Atelier Brun" } : null,
}));
vi.mock("~/stt/useSTTConnection", () => ({
  useSTTConnection: () => ({ isLoading: false }),
}));
vi.mock("~/stt/useRunBatch", () => ({
  useRunBatch: () => mocks.runBatch,
  isStoppedTranscriptionError: () => false,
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

const MEETING = "meeting-1";

function nativeSession(): TranscriptionSession {
  return {
    session_id: MEETING,
    file_path: "",
    provider: "realtime",
    model: "nvidia-streaming",
    started_at_ms: 0,
    resume_context: serializeBatchResumeContext({ promotion: "whole_session" }),
    completed: false,
  };
}

/** Le chargement précédent : un battement enregistre le worker (même
 * identifiant après le rechargement), puis sa tâche est laissée en cours. */
async function jobLeftByReload(status: string) {
  const { recordingImportHeartbeat } = await import("./recording-import");
  await recordingImportHeartbeat();
  const workerId = String(
    query("SELECT id FROM local_recording_import_worker")[0]?.id,
  );
  mocks.database!.exec(
    `INSERT INTO sessions (id, owner_user_id, title, metadata_json)
     VALUES ('${MEETING}', 'user-1', 'Point Atelier Brun', '{}')`,
  );
  mocks.database!.exec(
    `INSERT INTO local_recording_import_jobs
       (id, meeting_id, file_path, processing_status, worker_id, updated_at)
     VALUES ('job-1', '${MEETING}', '/recordings/point.wav', '${status}',
       '${workerId}', unixepoch() - 5)`,
  );
}

/** Le nouveau chargement de l'interface monte la reprise et le worker. */
async function reload() {
  vi.resetModules();
  const { BatchTranscriptionRecovery } =
    await import("./batch-transcription-recovery");
  const { RecordingImportWorker, recordingImportHeartbeat } =
    await import("./recording-import");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (recoveryKey: string) => (
    <QueryClientProvider client={client!}>
      <BatchTranscriptionRecovery key={recoveryKey} />
      <RecordingImportWorker />
    </QueryClientProvider>
  );
  const view = render(tree("first"));
  // Démonte et remonte la reprise seule (route quittée puis retrouvée).
  const remountRecovery = () => view.rerender(tree("second"));
  return { view, recordingImportHeartbeat, remountRecovery };
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function job() {
  return query(
    "SELECT processing_status, summary_status, error FROM local_recording_import_jobs WHERE id = 'job-1'",
  )[0] as { processing_status: string; summary_status: string; error: string };
}

function failure() {
  const metadata = JSON.parse(
    String(
      query("SELECT metadata_json FROM sessions WHERE id = ?", [MEETING])[0]
        ?.metadata_json,
    ),
  ) as { transcription_failure?: { code: string; message: string } };
  return metadata.transcription_failure;
}

function summaries() {
  return (
    mocks.enhanceAndWait.mock.calls.length +
    mocks.queueAutoEnhance.mock.calls.length
  );
}

function deferred() {
  let settle!: (error?: Error) => void;
  const promise = new Promise<void>((resolve, reject) => {
    settle = (error) => (error ? reject(error) : resolve());
  });
  return { promise, settle };
}

describe("agent import after the interface reloads", () => {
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
    mocks.meetingFound = true;
    mocks.listingGate = null;
    llm.set(true);
    mocks.enhanceAndWait.mockResolvedValue("done");
    mocks.queueAutoEnhance.mockResolvedValue({ type: "queued" });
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

  it("finishes a resumed transcription as done, with one summary and no failure notice", async () => {
    await jobLeftByReload("transcribing");
    mocks.sessions = [nativeSession()];
    const resumed = deferred();
    mocks.runBatch.mockReturnValue(resumed.promise);

    await reload();
    await wait(3000);
    expect(mocks.runBatch).toHaveBeenCalledTimes(1);
    expect(job().processing_status).toBe("transcribing");

    resumed.settle();
    await wait(3000);

    expect(job()).toMatchObject({
      processing_status: "done",
      summary_status: "done",
    });
    expect(mocks.enhanceAndWait).toHaveBeenCalledTimes(1);
    expect(summaries()).toBe(1);
    expect(failure()).toBeUndefined();
  });

  it("fails once with the usual notice when the native side has nothing to resume", async () => {
    await jobLeftByReload("transcribing");

    await reload();
    await wait(3000);

    expect(job().processing_status).toBe("failed");
    expect(failure()).toEqual({
      code: "agent_import",
      message: "agent import interrupted",
    });
    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(summaries()).toBe(0);
  });

  it("fails once with the reason when the resumed transcription fails", async () => {
    await jobLeftByReload("transcribing");
    mocks.sessions = [nativeSession()];
    mocks.runBatch.mockRejectedValue(new Error("Server error (500)."));

    await reload();
    await wait(3000);

    expect(job().processing_status).toBe("failed");
    expect(failure()).toEqual({
      code: "agent_import",
      message: "Server error (500).",
    });
    // Issue 861 : l'avis de la note est le seul signal, sans toast en plus.
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(summaries()).toBe(0);
  });

  it("fails once a job that was still reading its recording", async () => {
    await jobLeftByReload("importing");

    await reload();
    await wait(3000);

    expect(job().processing_status).toBe("failed");
    expect(failure()).toEqual({
      code: "agent_import",
      message: "agent import interrupted",
    });
    expect(summaries()).toBe(0);
  });

  it("starts the summary again once and finishes as done", async () => {
    await jobLeftByReload("summarizing");

    await reload();
    await wait(3000);

    expect(job()).toMatchObject({
      processing_status: "done",
      summary_status: "done",
    });
    expect(mocks.enhanceAndWait).toHaveBeenCalledTimes(1);
    expect(summaries()).toBe(1);
    expect(failure()).toBeUndefined();
  });

  // Course : la reprise native aboutit avant que le worker ne reprenne la
  // tâche (ici, le modèle de synthèse n'est pas encore prêt).
  it("keeps one summary and one final state when the resume ends before the adoption", async () => {
    await jobLeftByReload("transcribing");
    mocks.sessions = [nativeSession()];
    mocks.runBatch.mockResolvedValue(undefined);
    llm.set(false);

    await reload();
    await wait(3000);
    expect(mocks.runBatch).toHaveBeenCalledTimes(1);
    expect(summaries()).toBe(0);

    act(() => llm.set(true));
    await wait(3000);

    expect(job().processing_status).toBe("done");
    expect(mocks.enhanceAndWait).toHaveBeenCalledTimes(1);
    expect(summaries()).toBe(1);
    expect(failure()).toBeUndefined();
  });

  it("keeps an adopted job out of the heartbeat while the resume runs", async () => {
    await jobLeftByReload("transcribing");
    mocks.sessions = [nativeSession()];
    const resumed = deferred();
    mocks.runBatch.mockReturnValue(resumed.promise);

    const { recordingImportHeartbeat } = await reload();
    await wait(3000);
    // Plus vieille que le délai de péremption : seul le rafraîchissement de
    // la tâche adoptée la garde hors du battement.
    mocks.database!.exec(
      "UPDATE local_recording_import_jobs SET updated_at = unixepoch() - 125",
    );
    await wait(10_000);
    await recordingImportHeartbeat();

    expect(job().processing_status).toBe("transcribing");
    expect(failure()).toBeUndefined();

    resumed.settle();
    await wait(3000);
    expect(job().processing_status).toBe("done");
  });

  // Revue : la reprise est démontée puis remontée avant de démarrer. Le
  // premier montage a pris la session, le second ne la liste plus : personne
  // ne la reprend, le worker ne doit pas l'attendre sans fin.
  it("fails once when the listed resume is never mounted", async () => {
    await jobLeftByReload("transcribing");
    mocks.sessions = [nativeSession()];

    const { remountRecovery } = await reload();
    remountRecovery();
    await wait(3000);

    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(job().processing_status).toBe("failed");
    expect(failure()).toEqual({
      code: "agent_import",
      message: "agent import interrupted",
    });
    expect(summaries()).toBe(0);
  });

  // Revue : la réunion est supprimée entre l'adoption de la tâche et le
  // départ de la reprise, qui attend sa note sans jamais démarrer.
  it("fails once when the listed resume never starts", async () => {
    await jobLeftByReload("transcribing");
    mocks.sessions = [nativeSession()];
    const listing = deferred();
    mocks.listingGate = listing.promise;

    await reload();
    await wait(3000);
    expect(job().processing_status).toBe("transcribing");
    mocks.meetingFound = false;
    listing.settle();
    await wait(30_000);
    expect(job().processing_status).toBe("transcribing");
    await wait(35_000);

    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(job().processing_status).toBe("failed");
    expect(failure()).toEqual({
      code: "agent_import",
      message: "agent import interrupted",
    });
    expect(summaries()).toBe(0);
  });
});
