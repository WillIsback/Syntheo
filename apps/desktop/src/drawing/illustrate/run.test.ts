import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  illustrateSummary: vi.fn(),
  tabulateSummary: vi.fn(),
  produceDiagram: vi.fn(),
  appendToSummary: vi.fn(),
}));
vi.mock("./pass", () => ({
  illustrateSummary: mocks.illustrateSummary,
  tabulateSummary: mocks.tabulateSummary,
}));
vi.mock("./append", () => ({ appendToSummary: mocks.appendToSummary }));
vi.mock("../summary/sketch-cleanups", async (original) => ({
  ...(await original<object>()),
  produceDiagram: mocks.produceDiagram,
}));

import { runIllustration, useIllustrationStore } from "./run";

// Lot 11 (spec § 11.3) : Schéma, Tableau ou Croquis, posé à la fin de la
// synthèse ; une seule illustration à la fois.
const io = {
  deps: {} as never,
  preferences: async () => ({ style: "diagramme", tableauFont: "kalam" }),
  labels: () => ({ kicker: "", legendSketch: "", legendAdded: "" }),
  language: async () => "fr",
};
const base = {
  model: { provider: "custom.chat" } as never,
  sessionId: "s",
  enhancedNoteId: "note-1",
  summary: "## Actions\n- Claire installe les postes.",
};
const DIAGRAM = {
  type: "processus",
  nodes: [{ id: "a", label: "A", source: "ajout" }],
};
const ATTRS = {
  attachmentId: "schema-1.png",
  src: "asset://schema-1.png",
  diagramSceneId: "schema-1.scene.json",
  sketchAttachmentId: null,
  drawingSceneId: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  useIllustrationStore.setState({ pending: {} });
  mocks.appendToSummary.mockResolvedValue(true);
});

describe("Illustrer", () => {
  it("Schéma : tire le schéma de la synthèse et le pose à la fin", async () => {
    mocks.illustrateSummary.mockResolvedValue(DIAGRAM);
    mocks.produceDiagram.mockResolvedValue(ATTRS);
    expect(await runIllustration({ ...base, kind: "schema" }, io)).toBe("done");
    expect(mocks.illustrateSummary.mock.calls[0][0]).toMatchObject({
      summary: base.summary,
      language: "fr",
    });
    expect(mocks.produceDiagram.mock.calls[0][0]).toMatchObject({
      model: DIAGRAM,
      look: { style: "diagramme" },
    });
    expect(mocks.produceDiagram.mock.calls[0][0].sketch).toBeUndefined();
    expect(mocks.appendToSummary).toHaveBeenCalledWith({
      sessionId: "s",
      enhancedNoteId: "note-1",
      blocks: [{ type: "image", attrs: ATTRS }],
    });
  });

  it("Croquis : le même schéma, dans le style Tableau", async () => {
    mocks.illustrateSummary.mockResolvedValue(DIAGRAM);
    mocks.produceDiagram.mockResolvedValue(ATTRS);
    await runIllustration({ ...base, kind: "croquis" }, io);
    expect(mocks.produceDiagram.mock.calls[0][0].look.style).toBe("tableau");
  });

  it("Tableau : un tableau de l'éditeur, modifiable", async () => {
    mocks.tabulateSummary.mockResolvedValue(
      "| Action | Qui |\n| --- | --- |\n| Postes | Claire |",
    );
    expect(await runIllustration({ ...base, kind: "tableau" }, io)).toBe(
      "done",
    );
    const [{ blocks }] = mocks.appendToSummary.mock.calls[0];
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("table");
    expect(JSON.stringify(blocks[0])).toContain("Claire");
    expect(mocks.produceDiagram).not.toHaveBeenCalled();
  });

  it("rend « empty » quand le modèle n'en tire rien, sans rien poser", async () => {
    mocks.illustrateSummary.mockResolvedValue(null);
    expect(await runIllustration({ ...base, kind: "schema" }, io)).toBe(
      "empty",
    );
    expect(mocks.appendToSummary).not.toHaveBeenCalled();
  });

  it("une seule illustration à la fois, et l'état est rendu à la fin", async () => {
    let release: (value: unknown) => void = () => {};
    mocks.illustrateSummary.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    mocks.produceDiagram.mockResolvedValue(ATTRS);
    const first = runIllustration({ ...base, kind: "schema" }, io);
    expect(useIllustrationStore.getState().pending.s).toBe("schema");
    expect(await runIllustration({ ...base, kind: "tableau" }, io)).toBe(
      "busy",
    );
    release(DIAGRAM);
    expect(await first).toBe("done");
    expect(useIllustrationStore.getState().pending.s).toBeUndefined();
  });

  it("rend « failed » sur une erreur, et libère l'état", async () => {
    mocks.illustrateSummary.mockRejectedValue(new Error("réseau"));
    expect(await runIllustration({ ...base, kind: "schema" }, io)).toBe(
      "failed",
    );
    expect(useIllustrationStore.getState().pending.s).toBeUndefined();
  });
});
