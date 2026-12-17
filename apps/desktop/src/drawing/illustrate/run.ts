// « Illustrer » (spec § 11.3, lot 11, issue 966) : Schéma, Tableau ou Croquis
// tiré de la synthèse, posé à sa fin. Une seule illustration à la fois par
// séance ; l'état vit en mémoire, comme celui de la mise au propre.
import type { LanguageModel } from "ai";
import { create } from "zustand";

import { md2json, type JSONContent } from "@syntheo/editor/markdown";

import type { DiagramType } from "../describe/diagram-schema";
import type { DiagramLabels } from "../diagram/paint";
import type { DrawingStoreDeps } from "../frame/store";
import {
  type DiagramPreferences,
  diagramLook,
  produceDiagram,
  providerIdOf,
} from "../summary/sketch-cleanups";
import { appendToSummary } from "./append";
import { illustrateSummary, tabulateSummary } from "./pass";

export type IllustrationKind = "schema" | "tableau" | "croquis";
export type IllustrationResult = "done" | "empty" | "failed" | "busy";

type IllustrationStore = { pending: Record<string, IllustrationKind> };
export const useIllustrationStore = create<IllustrationStore>(() => ({
  pending: {},
}));

function setPending(sessionId: string, kind: IllustrationKind | null) {
  useIllustrationStore.setState((store) => {
    const pending = { ...store.pending };
    if (kind) pending[sessionId] = kind;
    else delete pending[sessionId];
    return { pending };
  });
}

export type IllustrationIo = {
  deps: DrawingStoreDeps;
  preferences: () => Promise<DiagramPreferences>;
  labels: (type: DiagramType) => DiagramLabels;
  /** Langue de la synthèse (code). */
  language: () => Promise<string | undefined>;
};

export async function runIllustration(
  input: {
    kind: IllustrationKind;
    model: LanguageModel;
    sessionId: string;
    enhancedNoteId: string;
    /** Synthèse en Markdown. */
    summary: string;
  },
  io: IllustrationIo,
): Promise<IllustrationResult> {
  if (useIllustrationStore.getState().pending[input.sessionId]) return "busy";
  setPending(input.sessionId, input.kind);
  try {
    const blocks = await illustrationBlocks(input, io);
    if (!blocks.length) return "empty";
    const placed = await appendToSummary({
      sessionId: input.sessionId,
      enhancedNoteId: input.enhancedNoteId,
      blocks,
    });
    return placed ? "done" : "failed";
  } catch (error) {
    console.warn("[drawing] illustration failed", error);
    return "failed";
  } finally {
    setPending(input.sessionId, null);
  }
}

async function illustrationBlocks(
  input: Parameters<typeof runIllustration>[0],
  io: IllustrationIo,
): Promise<JSONContent[]> {
  const pass = {
    model: input.model,
    providerId: providerIdOf(input.model),
    summary: input.summary,
    language: await io.language().catch(() => undefined),
  };
  if (input.kind === "tableau") {
    const markdown = await tabulateSummary(pass);
    if (!markdown) return [];
    return (md2json(markdown).content ?? []).filter(
      (block) => block.type === "table",
    );
  }
  const diagram = await illustrateSummary(pass);
  if (!diagram) return [];
  const attrs = await produceDiagram({
    deps: io.deps,
    sessionId: input.sessionId,
    model: diagram,
    // « Croquis » : le même schéma, comme dessiné à la main (style Tableau).
    look: diagramLook(
      input.kind === "croquis" ? "tableau" : null,
      await io.preferences(),
    ),
    labels: io.labels,
  });
  return [{ type: "image", attrs }];
}
