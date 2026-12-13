import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Pied de figure de la synthèse (spec § 2.3) : croquis en cours, échec avec
// « Réessayer », schéma avec sa mention, sa légende, « Garder le croquis
// seul », « Régénérer » et les menus Style et Type.
const mocks = vi.hoisted(() => ({
  model: { provider: "custom.chat" } as unknown,
  regenerateDiagram: vi.fn(),
  relayoutDiagram: vi.fn(),
  loadDrawingScene: vi.fn(),
  editSketchInSummary: vi.fn(),
}));
vi.mock("~/ai/hooks", () => ({ useLanguageModel: () => mocks.model }));
vi.mock("~/session/hooks/useAttachmentResolver", () => ({
  useAttachmentResolver: () => (id: string) => ({
    path: `/a/${id}`,
    src: `asset://${id}`,
  }),
}));
vi.mock("./figure-actions", () => ({
  regenerateDiagram: mocks.regenerateDiagram,
  relayoutDiagram: mocks.relayoutDiagram,
}));

vi.mock("../frame/store", () => ({ loadDrawingScene: mocks.loadDrawingScene }));
vi.mock("./edit-sketch", () => ({
  editSketchInSummary: mocks.editSketchInSummary,
}));
vi.mock("./note-sync", () => ({ syncSketchInNotes: vi.fn() }));
vi.mock("../surface/drawing-surface", () => ({
  DrawingSurface: ({
    onFinish,
  }: {
    onFinish: (r: { scene: unknown; png: Uint8Array }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onFinish({ scene: { edited: true }, png: new Uint8Array([1]) })
      }
    >
      cadre de dessin
    </button>
  ),
}));

import { setCleanupState, useCleanupStatusStore } from "./cleanup-status";
import type { DiagramFile } from "./diagram-file";
import { createSummaryFigure } from "./summary-figure";

function file(origins: ("croquis" | "ajout")[]): DiagramFile {
  return {
    version: 1,
    model: {
      type: "flux",
      title: "",
      direction: "droite",
      groups: [],
      nodes: [{ id: "a", label: "Postes", source: "croquis" }],
      links: [],
    },
    scene: {
      version: 1,
      type: "flux",
      title: "",
      style: null,
      width: 680,
      height: 200,
      groups: [],
      nodes: origins.map((origin, i) => ({
        id: `n${i}`,
        label: `Nœud ${i}`,
        kind: "box",
        weight: "normal",
        origin,
      })),
      links: [],
      el: Object.fromEntries(
        origins.map((_, i) => [`n${i}`, { x: 0, y: 0, w: 10, h: 10, seed: 1 }]),
      ),
    },
    look: { style: "diagramme", labelFont: "kalam" },
  };
}

const NEXT = {
  attachmentId: "schema-2.png",
  src: "asset://schema-2.png",
  diagramSceneId: "schema-2.scene.json",
  sketchAttachmentId: "dessin-1.png",
  drawingSceneId: "dessin-1.scene.json",
};

const SKETCH = {
  attachmentId: "dessin-1.png",
  drawingSceneId: "dessin-1.scene.json",
};
const DIAGRAM = {
  attachmentId: "schema-1.png",
  diagramSceneId: "schema-1.scene.json",
  sketchAttachmentId: "dessin-1.png",
  drawingSceneId: "dessin-1.scene.json",
};

let loaded: DiagramFile | null;
const Footer = createSummaryFigure(
  {
    deps: {} as never,
    sessionId: "s",
    preferences: async () => ({ style: undefined, tableauFont: undefined }),
    labels: () => ({ kicker: "", legendSketch: "", legendAdded: "" }),
    meeting: async () => ({ note: "", transcripts: [] }),
  },
  async () => loaded,
);

beforeEach(() => {
  loaded = file(["croquis"]);
  useCleanupStatusStore.setState({ states: {} });
  mocks.regenerateDiagram.mockReset();
  mocks.relayoutDiagram.mockReset();
});
afterEach(cleanup);

describe("pied de figure de la synthèse", () => {
  it("ne rend rien sous une image ordinaire ou un croquis au repos", () => {
    const { container, rerender } = render(
      <Footer attrs={{ attachmentId: "photo.png" }} update={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
    rerender(<Footer attrs={SKETCH} update={vi.fn()} />);
    expect(container.textContent).toBe("");
  });

  it("annonce la mise au propre en cours", () => {
    setCleanupState("s", "dessin-1.png", "pending");
    render(<Footer attrs={SKETCH} update={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toContain(
      "Tidying up the diagram…",
    );
  });

  it("signale l'échec et réessaie sur la scène actuelle du croquis", async () => {
    setCleanupState("s", "dessin-1.png", "failed");
    mocks.regenerateDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={SKETCH} update={update} />);

    expect(screen.getByText("Diagram not tidied up")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
    expect(mocks.regenerateDiagram.mock.calls[0][1].sketch).toEqual({
      attachmentId: "dessin-1.png",
      sceneId: "dessin-1.scene.json",
    });
    expect(useCleanupStatusStore.getState().states).toEqual({});
  });

  it("garde l'échec visible quand la nouvelle passe ne donne rien", async () => {
    setCleanupState("s", "dessin-1.png", "failed");
    mocks.regenerateDiagram.mockResolvedValue(null);
    const update = vi.fn();
    render(<Footer attrs={SKETCH} update={update} />);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(screen.getByText("Diagram not tidied up")).not.toBeNull(),
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("montre la mention à vérifier, sans légende si une seule provenance", async () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    expect(
      screen.getByText("Reproduced from your sketch · check it"),
    ).not.toBeNull();
    await act(async () => {});
    expect(screen.queryByText("Added by Syntheo")).toBeNull();
  });

  it("montre la légende quand le schéma complète le croquis", async () => {
    loaded = file(["croquis", "ajout"]);
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    expect(await screen.findByText("Added by Syntheo")).not.toBeNull();
    expect(screen.getByText("Your sketch").className).toContain(
      "text-user-ink",
    );
  });

  it("rend l'image au croquis seul, par une modification du nœud", () => {
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Keep the sketch only" }),
    );
    expect(update).toHaveBeenCalledWith({
      attachmentId: "dessin-1.png",
      src: null,
      diagramSceneId: null,
      sketchAttachmentId: null,
    });
  });

  it("régénère le schéma depuis la scène actuelle du croquis", async () => {
    mocks.regenerateDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
  });

  // Issue 964 : à taille réelle d'emblée (PNG jusqu'à 1280 px), le croquis
  // débordait d'un écran de portable, sans moyen de l'ajuster.
  it("montre le croquis d'origine ajusté à la fenêtre, puis à taille réelle", () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "See the original sketch" }),
    );
    const image = screen.getByRole("img", { name: "Original sketch" });
    expect(image.getAttribute("src")).toBe("asset://dessin-1.png");
    expect(image.getAttribute("data-zoom")).toBe("fit");
    expect(image.className).toContain("max-w-full");

    fireEvent.click(screen.getByRole("button", { name: "Actual size" }));
    expect(image.getAttribute("data-zoom")).toBe("actual");
    expect(image.className).toContain("max-w-none");

    fireEvent.click(screen.getByRole("button", { name: "Fit to window" }));
    expect(image.getAttribute("data-zoom")).toBe("fit");
  });

  // Alpha 0.10.0-2 (QA, D1) : taille réelle, défilement à droite jusqu'au
  // bout, puis « Ajuster à la fenêtre » : la fenêtre restait défilée
  // (scrollLeft 104 sans rien à défiler), image et titre coupés.
  it("revient en haut à gauche en repassant à l'ajusté", () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "See the original sketch" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }));
    const dialog = screen.getByRole("dialog");
    dialog.scrollLeft = 104;
    dialog.scrollTop = 40;
    fireEvent.click(screen.getByRole("button", { name: "Fit to window" }));
    expect(dialog.scrollLeft).toBe(0);
    expect(dialog.scrollTop).toBe(0);
  });

  it("remet en page dans le type choisi, sans rappeler le modèle", async () => {
    mocks.relayoutDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    const trigger = await screen.findByRole("button", { name: "Type" });
    await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false));
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Org chart" }),
    );

    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
    expect(mocks.relayoutDiagram.mock.calls[0][1]).toMatchObject({
      diagramSceneId: "schema-1.scene.json",
      type: "organigramme",
    });
    expect(mocks.regenerateDiagram).not.toHaveBeenCalled();
  });

  it("change le style de ce schéma seulement", async () => {
    mocks.relayoutDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    const trigger = await screen.findByRole("button", { name: "Style" });
    await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false));
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Whiteboard" }),
    );

    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
    expect(mocks.relayoutDiagram.mock.calls[0][1]).toMatchObject({
      style: "tableau",
    });
  });

  it("« Modifier le croquis » ouvre le cadre, puis pose le schéma refait depuis le croquis modifié", async () => {
    const update = vi.fn();
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 680,
      height: 300,
      elements: [],
    });
    const edited = {
      ...NEXT,
      sketchAttachmentId: "dessin-2.png",
      drawingSceneId: "dessin-2.scene.json",
    };
    mocks.editSketchInSummary.mockResolvedValue({
      attrs: edited,
      regenerated: true,
    });
    render(<Footer attrs={DIAGRAM} update={update} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit the sketch" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "cadre de dessin" }),
    );

    await waitFor(() => expect(update).toHaveBeenCalledWith(edited));
    const [, input] = mocks.editSketchInSummary.mock.calls[0] as [
      unknown,
      { old: unknown; scene: unknown },
    ];
    expect(input.old).toEqual({
      attachmentId: "dessin-1.png",
      sceneId: "dessin-1.scene.json",
    });
    expect(input.scene).toEqual({ edited: true });
  });
});
