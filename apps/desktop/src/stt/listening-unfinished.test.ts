import { describe, expect, it } from "vitest";

import { isListeningUnfinished } from "./listening-unfinished";

import type { SessionMode } from "~/store/zustand/listener/general-shared-state";

const paused = {
  sessionId: "s1",
  elapsedSeconds: 42,
  phase: "paused" as const,
};

function state(mode: SessionMode, pause: typeof paused | null = null) {
  return { getSessionMode: () => mode, live: { pause } };
}

describe("isListeningUnfinished", () => {
  it.each<[string, ReturnType<typeof state>, boolean]>([
    ["no listening", state("inactive"), false],
    ["active listening", state("active"), true],
    ["finalizing", state("finalizing"), true],
    // Issue 969 : la pause n'ouvre aucune capture mais l'écoute continue.
    ["paused listening", state("inactive", paused), true],
    [
      "another note paused",
      state("inactive", { ...paused, sessionId: "s2" }),
      false,
    ],
  ])("%s", (_label, listener, expected) => {
    expect(isListeningUnfinished(listener, "s1")).toBe(expected);
  });
});
