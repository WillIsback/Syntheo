import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";

import {
  LocalImportCancelled,
  pauseLocalImportForListening,
  runLocalImport,
  useLocalImportPhase,
  waitForListeningToEnd,
} from "./local-import-priority";

const mocks = vi.hoisted(() => ({
  toastInfo: vi.fn(),
}));

const listener = vi.hoisted(() => ({
  store: null as unknown as import("zustand").StoreApi<{
    live: { status: string; loading: boolean };
  }>,
}));

vi.mock("~/store/zustand/listener/instance", () => ({
  get listenerStore() {
    return listener.store;
  },
}));
vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { info: mocks.toastInfo, dismiss: vi.fn() },
}));

const setLive = (status: string) =>
  listener.store.setState({ live: { status, loading: false } });

beforeEach(() => {
  vi.clearAllMocks();
  listener.store = create(() => ({
    live: { status: "inactive", loading: false },
  }));
});

afterEach(() => {
  useLocalImportPhase.setState({ phase: null });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

it("queues an import requested during listening", async () => {
  setLive("active");
  const run = vi.fn(async () => "done");
  const job = runLocalImport(run);
  await Promise.resolve();
  expect(useLocalImportPhase.getState().phase).toBe("waiting_for_listening");
  expect(run).not.toHaveBeenCalled();
  expect(mocks.toastInfo).toHaveBeenCalledWith(
    "The import will resume when listening ends.",
    expect.anything(),
  );
  setLive("inactive");
  await expect(job).resolves.toBe("done");
  expect(run).toHaveBeenCalledTimes(1);
});

it("pauses a local import when listening starts and resumes it after", async () => {
  const first = deferred<string>();
  const signals: AbortSignal[] = [];
  const run = vi.fn((signal: AbortSignal) => {
    signals.push(signal);
    if (signals.length === 1) {
      // Un envoi annulé rejette, comme startTranscription sur abort.
      signal.addEventListener("abort", () => first.resolve("aborted"));
      return first.promise.then(() => {
        throw new DOMException("aborted", "AbortError");
      });
    }
    return Promise.resolve("transcript");
  });
  const job = runLocalImport(run);
  await Promise.resolve();
  expect(useLocalImportPhase.getState().phase).toBe("running");
  setLive("active");
  pauseLocalImportForListening();
  await vi.waitFor(() =>
    expect(useLocalImportPhase.getState().phase).toBe("paused_for_listening"),
  );
  expect(signals[0]?.aborted).toBe(true);
  expect(mocks.toastInfo).toHaveBeenCalledWith(
    "Import paused during listening. It will resume on its own.",
    expect.anything(),
  );
  expect(run).toHaveBeenCalledTimes(1);
  setLive("inactive");
  // Une seule transcription : celle de la reprise.
  await expect(job).resolves.toBe("transcript");
  expect(run).toHaveBeenCalledTimes(2);
  expect(useLocalImportPhase.getState().phase).toBeNull();
});

it("a pause without a local import changes nothing", () => {
  expect(() => pauseLocalImportForListening()).not.toThrow();
  expect(useLocalImportPhase.getState().phase).toBeNull();
});

it("cancelling while waiting rejects without sending", async () => {
  setLive("active");
  const controller = new AbortController();
  const run = vi.fn(async () => "done");
  const job = runLocalImport(run, controller.signal);
  controller.abort(new Error("cancelled by the user"));
  await expect(job).rejects.toThrow("cancelled by the user");
  expect(run).not.toHaveBeenCalled();
});

it("a cancellation by the caller during the run is not a pause", async () => {
  const controller = new AbortController();
  const run = vi.fn(
    (signal: AbortSignal) =>
      new Promise<string>((_, reject) =>
        signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      ),
  );
  const job = runLocalImport(run, controller.signal);
  await Promise.resolve();
  controller.abort();
  await expect(job).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(1);
});

it("waitForListeningToEnd resolves at once without listening", async () => {
  await expect(waitForListeningToEnd()).resolves.toBeUndefined();
});

it("pauses every local import running, and keeps the phase until the last ends", async () => {
  const signals: AbortSignal[] = [];
  const pausable = (signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<string>((resolve, reject) => {
      if (signals.length > 2) {
        resolve("again");
        return;
      }
      signal.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  };
  const a = runLocalImport(pausable);
  const b = runLocalImport(pausable);
  await Promise.resolve();
  setLive("active");
  pauseLocalImportForListening();
  await vi.waitFor(() =>
    expect(signals.filter((s) => s.aborted)).toHaveLength(2),
  );
  setLive("inactive");
  await expect(a).resolves.toBe("again");
  await expect(b).resolves.toBe("again");
  expect(useLocalImportPhase.getState().phase).toBeNull();
});

// Issue 902 : la note est supprimée pendant l'attente (par la personne, par
// exemple) : l'import s'arrête avant de transcrire, sans erreur à afficher.
it("cancels a waiting import whose note is gone", async () => {
  setLive("active");
  const run = vi.fn(async () => "done");
  const isGone = vi.fn(async () => true);
  const job = runLocalImport(run, undefined, { isGone });
  await Promise.resolve();
  expect(useLocalImportPhase.getState().phase).toBe("waiting_for_listening");

  setLive("inactive");

  await expect(job).rejects.toBeInstanceOf(LocalImportCancelled);
  expect(run).not.toHaveBeenCalled();
  expect(isGone).toHaveBeenCalledTimes(1);
  expect(useLocalImportPhase.getState().phase).toBeNull();
});

it("cancels a paused import whose note is gone", async () => {
  const first = deferred<string>();
  const run = vi.fn(
    (signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        void first.promise.then(resolve);
      }),
  );
  let gone = false;
  const job = runLocalImport(run, undefined, { isGone: async () => gone });
  await Promise.resolve();
  expect(run).toHaveBeenCalledTimes(1);

  setLive("active");
  pauseLocalImportForListening();
  await Promise.resolve();
  gone = true;
  setLive("inactive");

  await expect(job).rejects.toBeInstanceOf(LocalImportCancelled);
  expect(run).toHaveBeenCalledTimes(1);
});

it("runs a waiting import whose note still exists", async () => {
  setLive("active");
  const run = vi.fn(async () => "done");
  const job = runLocalImport(run, undefined, { isGone: async () => false });
  await Promise.resolve();
  setLive("inactive");

  await expect(job).resolves.toBe("done");
  expect(run).toHaveBeenCalledTimes(1);
});
