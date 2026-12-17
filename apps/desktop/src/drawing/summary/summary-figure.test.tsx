import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Pied de figure de la synthèse (spec § 2.3) : croquis en cours, échec avec
// « Réessayer », schéma avec sa mention, sa légende, « Garder le croquis
// seul », « Régénérer » et les menus Style et Type.
const mocks = vi.hoisted(() => ({
  model: { provider: "custom.chat" } as unknown,
  regenerateDiagram: vi.fn(),
  regenerateIllustration: vi.fn(),
  relayoutDiagram: vi.fn(),
  loadDrawingScene: vi.fn(),
  editSketchInSummary: vi.fn(),
  syncSketchInNotes: vi.fn(async (): Promise<unknown> => null),
  saveEditedDiagram: vi.fn(),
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
  regenerateIllustration: mocks.regenerateIllustration,
  relayoutDiagram: mocks.relayoutDiagram,
  saveEditedDiagram: mocks.saveEditedDiagram,
}));
vi.mock("./diagram-editor", () => ({
  DiagramEditor: ({
    onFinish,
    onCancel,
  }: {
    onFinish: (r: { scene: unknown; edits: unknown }) => void;
    onCancel: () => void;
  }) => (
    <>
      <button
        type="button"
        onClick={() =>
          onFinish({
            scene: { edited: true },
            edits: { renamed: {}, removed: ["n0"] },
          })
        }
      >
        terminer l'édition
      </button>
      <button type="button" onClick={onCancel}>
        annuler l'édition
      </button>
    </>
  ),
}));

vi.mock("../frame/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../frame/store")>()),
  loadDrawingScene: mocks.loadDrawingScene,
}));
vi.mock("./edit-sketch", () => ({
  editSketchInSummary: mocks.editSketchInSummary,
}));
vi.mock("./note-sync", () => ({ syncSketchInNotes: mocks.syncSketchInNotes }));
vi.mock("../surface/drawing-surface", () => ({
  DrawingSurface: ({
    initialScene,
    onFinish,
    escapeFinishes,
    cancelable,
  }: {
    initialScene: { elements: { origin?: string; type: string }[] };
    onFinish: (r: { scene: unknown; png: Uint8Array }) => void;
    escapeFinishes?: boolean;
    cancelable?: boolean;
  }) => (
    <>
      <button
        type="button"
        data-escape-finishes={String(escapeFinishes ?? true)}
        data-cancelable={String(cancelable ?? false)}
        data-added-boxes={
          initialScene.elements.filter(
            (e) => e.origin === "ajout" && e.type === "rect",
          ).length
        }
        onClick={() =>
          onFinish({ scene: { edited: true }, png: new Uint8Array([1]) })
        }
      >
        cadre de dessin
      </button>
      <button
        type="button"
        onClick={() =>
          onFinish({
            scene: {
              ...initialScene,
              elements: initialScene.elements.filter(
                (e) => e.origin !== "ajout",
              ),
            },
            png: new Uint8Array([1]),
          })
        }
      >
        supprimer les ajouts
      </button>
    </>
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
    summary: async () => "",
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

// Issue 992 (maquette A, choix de William) : le reste des actions est dans
// le menu « … ». Ouvre le menu et rend l'élément nommé, une fois actif.
async function fromMore(name: string, role = "menuitem") {
  const trigger = await screen.findByRole("button", { name: "More actions" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  const item = await screen.findByRole(role, { name });
  await waitFor(() =>
    expect(item.getAttribute("aria-disabled")).not.toBe("true"),
  );
  return item;
}

async function notInMore(name: string) {
  const trigger = await screen.findByRole("button", { name: "More actions" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  await screen.findByRole("menu");
  return screen.queryByRole("menuitem", { name });
}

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

  // QA 0.10.0-6 (G1010) : le modèle n'a rien rendu ; le schéma provisoire
  // reste, et le pied le dit, avec « Régénérer » à côté.
  it("dit que le schéma n'a pas été complété", async () => {
    loaded = file(["croquis"]);
    setCleanupState("s", "dessin-1.png", "incomplete");
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    expect(
      await screen.findByText(
        "Syntheo could not complete this diagram: it shows your sketch only.",
      ),
    ).toBeTruthy();
    expect(await fromMore("Regenerate")).toBeTruthy();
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

  it("rend l'image au croquis seul, par une modification du nœud", async () => {
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    fireEvent.click(await fromMore("Keep the sketch only"));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          attachmentId: "dessin-1.png",
          src: null,
          diagramSceneId: null,
          sketchAttachmentId: null,
        }),
      ),
    );
  });

  // QA 0.10.0-13 : l'image du croquis seul reprend le texte alternatif du
  // croquis, pas celui du schéma.
  it("le croquis seul reprend le texte alternatif du croquis", async () => {
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 680,
      height: 300,
      elements: [
        { id: "t", type: "text", ink: "green", x: 10, y: 10, text: "Fournil" },
      ],
    });
    const update = vi.fn();
    render(
      <Footer
        attrs={{ ...DIAGRAM, alt: "Tidied-up diagram: Four" }}
        update={update}
      />,
    );
    fireEvent.click(await fromMore("Keep the sketch only"));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![0].alt).toMatch(/^Drawing.*Fournil/);
  });

  it("régénère le schéma depuis la scène actuelle du croquis", async () => {
    mocks.regenerateDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    fireEvent.click(await fromMore("Regenerate"));
    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
  });

  // Décision de William (spec § 12.8, issue 971) : une consigne en langage
  // naturel oriente la régénération.
  it("régénère avec la consigne de l'utilisateur", async () => {
    mocks.regenerateDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    fireEvent.click(await fromMore("Regenerate with an instruction…"));
    const field = await screen.findByRole("textbox", {
      name: "What should change?",
    });
    expect(field.getAttribute("maxlength")).toBe("300");
    fireEvent.change(field, {
      target: { value: "Ajoute l'étape de livraison après le fournil." },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate this diagram" }),
    );
    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
    expect(mocks.regenerateDiagram.mock.calls[0]![1]).toMatchObject({
      instruction: "Ajoute l'étape de livraison après le fournil.",
    });
  });

  // Issue 973 (retour de William sur la fenêtre de l'issue 964) : plus de
  // fenêtre ; « Schéma / Croquis » bascule l'image sur place.
  it("bascule sur place vers le croquis d'origine, puis revient au schéma", () => {
    const showAlternate = vi.fn();
    render(
      <Footer attrs={DIAGRAM} update={vi.fn()} showAlternate={showAlternate} />,
    );
    const pressed = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");
    expect(pressed("Diagram")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Sketch" }));
    expect(showAlternate).toHaveBeenLastCalledWith({
      src: "asset://dessin-1.png",
      alt: "Original sketch",
    });
    expect(pressed("Sketch")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Diagram" }));
    expect(showAlternate).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "See the original sketch" }),
    ).toBeNull();
  });

  it("remet en page dans le type choisi, sans rappeler le modèle", async () => {
    mocks.relayoutDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} />);
    fireEvent.click(await fromMore("Org chart", "menuitemradio"));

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
    fireEvent.click(await fromMore("Whiteboard", "menuitemradio"));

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

    fireEvent.click(await fromMore("Edit the sketch"));
    const frame = await screen.findByRole("button", {
      name: "cadre de dessin",
    });
    // Décision de William (QA 0.10.0-4) : Échap ne termine pas ici.
    expect(frame.getAttribute("data-escape-finishes")).toBe("false");
    expect(frame.getAttribute("data-cancelable")).toBe("true");
    fireEvent.click(frame);

    // Décision de William (QA 0.10.0-3) : Ctrl Z ne défait pas ce geste.
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(edited, { history: false }),
    );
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

  // Point 3 de la QA 0.10.0-5, option A « Dans le croquis » (décision de
  // William) : les boîtes ajoutées par le modèle s'ouvrent dans le croquis ;
  // supprimées, elles sont retenues pour ne pas revenir.
  it("« Modifier le croquis » ouvre les ajouts du schéma dans le croquis, et retient ceux supprimés", async () => {
    loaded = file(["croquis", "ajout"]);
    mocks.loadDrawingScene.mockResolvedValue({
      version: 1,
      width: 680,
      height: 300,
      elements: [
        { id: "r1", type: "rect", ink: "green", x: 30, y: 60, w: 140, h: 60 },
        {
          id: "t1",
          type: "text",
          ink: "green",
          x: 40,
          y: 70,
          text: "Nœud 0",
          in: "r1",
        },
      ],
    });
    mocks.editSketchInSummary.mockClear();
    mocks.editSketchInSummary.mockResolvedValue({
      attrs: { ...NEXT, sketchAttachmentId: "dessin-3.png" },
      regenerated: true,
    });
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    fireEvent.click(await fromMore("Edit the sketch"));
    const frame = await screen.findByRole("button", {
      name: "cadre de dessin",
    });
    expect(frame.getAttribute("data-added-boxes")).toBe("1");
    fireEvent.click(
      screen.getByRole("button", { name: "supprimer les ajouts" }),
    );
    await waitFor(() => expect(mocks.editSketchInSummary).toHaveBeenCalled());
    const [, input] = mocks.editSketchInSummary.mock.calls[0] as [
      unknown,
      { scene: { declined?: string[] } },
    ];
    expect(input.scene.declined).toEqual(["Nœud 1"]);
  });

  // Décision de William (QA 0.10.0-3, option B) : pas d'annulation entre
  // les deux documents ; « Revenir au croquis précédent » remet l'ancien
  // croquis et l'ancien schéma dans la synthèse et dans Mes notes, sans
  // rappeler le modèle, jusqu'à la modification suivante.
  it("« Revenir au croquis précédent » remet l'ancien croquis partout", async () => {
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
    const notesBefore = {
      src: "asset://dessin-1.png",
      attachmentId: "dessin-1.png",
      drawingSceneId: "dessin-1.scene.json",
      alt: "Dessin",
    };
    mocks.syncSketchInNotes.mockResolvedValueOnce(notesBefore);
    mocks.editSketchInSummary.mockImplementation(
      async (
        _context: unknown,
        _input: unknown,
        options: {
          syncNotes: (old: string, next: unknown) => Promise<unknown>;
        },
      ) => {
        await options.syncNotes("dessin-1.png", {
          attachmentId: "dessin-2.png",
        });
        return { attrs: edited, regenerated: true };
      },
    );
    const { rerender } = render(
      <Footer
        attrs={{ ...DIAGRAM, src: "asset://schema-1.png" }}
        update={update}
      />,
    );
    expect(await notInMore("Back to the previous sketch")).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(await fromMore("Edit the sketch"));
    fireEvent.click(
      await screen.findByRole("button", { name: "cadre de dessin" }),
    );
    await waitFor(() => expect(update).toHaveBeenCalled());
    rerender(<Footer attrs={edited} update={update} />);

    fireEvent.click(await fromMore("Back to the previous sketch"));
    expect(update).toHaveBeenLastCalledWith(
      { ...DIAGRAM, src: "asset://schema-1.png" },
      { history: false },
    );
    expect(mocks.syncSketchInNotes).toHaveBeenLastCalledWith(
      "s",
      "dessin-2.png",
      notesBefore,
    );
    rerender(
      <Footer
        attrs={{ ...DIAGRAM, src: "asset://schema-1.png" }}
        update={update}
      />,
    );
    expect(await notInMore("Back to the previous sketch")).toBeNull();
  });

  // Lot 11, « Illustrer » (spec § 11.3) : un schéma tiré de la synthèse,
  // sans croquis, a le même pied, sans ce qui touche au croquis.
  describe("schéma tiré de la synthèse", () => {
    const ILLUSTRATION = {
      attachmentId: "schema-9.png",
      diagramSceneId: "schema-9.scene.json",
    };

    it("dit qu'il est proposé d'après la synthèse, sans les gestes du croquis", async () => {
      loaded = file(["ajout"]);
      render(<Footer attrs={ILLUSTRATION} update={vi.fn()} />);
      expect(
        await screen.findByText(
          "Proposed by Syntheo from the summary · check it",
        ),
      ).toBeTruthy();
      expect(screen.queryByRole("group", { name: "Show" })).toBeNull();
      expect(await notInMore("Edit the sketch")).toBeNull();
      expect(
        screen.queryByRole("menuitem", { name: "Keep the sketch only" }),
      ).toBeNull();
      expect(
        screen.getByRole("menuitemradio", { name: "Whiteboard" }),
      ).toBeTruthy();
      expect(
        screen.getByRole("menuitemradio", { name: "Org chart" }),
      ).toBeTruthy();
    });

    it("« Régénérer » refait le schéma depuis la synthèse", async () => {
      loaded = file(["ajout"]);
      const update = vi.fn();
      const next = { ...ILLUSTRATION, attachmentId: "schema-10.png" };
      mocks.regenerateIllustration.mockResolvedValue(next);
      render(<Footer attrs={ILLUSTRATION} update={update} />);
      fireEvent.click(await fromMore("Regenerate"));
      await waitFor(() => expect(update).toHaveBeenCalledWith(next));
      expect(mocks.regenerateIllustration.mock.calls[0][1]).toMatchObject({
        model: mocks.model,
      });
    });

    it("garde le schéma et le dit quand la nouvelle passe échoue", async () => {
      loaded = file(["ajout"]);
      const update = vi.fn();
      mocks.regenerateIllustration.mockResolvedValue(null);
      render(<Footer attrs={ILLUSTRATION} update={update} />);
      fireEvent.click(await fromMore("Regenerate"));
      expect(
        await screen.findByText(
          "Regeneration failed, the diagram is unchanged.",
        ),
      ).toBeTruthy();
      expect(update).not.toHaveBeenCalled();
    });
  });
});

// Issue 992 (maquette A, choix de William) : une ligne, la mention et la
// légende, « Schéma / Croquis », « Modifier », puis le menu « … ».
describe("pied de figure en une ligne", () => {
  it("ne montre que la bascule, « Modifier » et « … », dans cet ordre de Tab", async () => {
    const { container } = render(
      <Footer attrs={DIAGRAM} update={vi.fn()} showAlternate={vi.fn()} />,
    );
    await act(async () => {});
    const names = [...container.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent,
    );
    expect(names).toEqual([
      "Diagram",
      "Sketch",
      "Edit the diagram",
      "More actions",
    ]);
    expect(
      screen.getByRole("button", { name: "Edit the diagram" }).textContent,
    ).toBe("Edit");
  });

  // QA 0.10.0-22 (D-H) : dans une fenêtre de 800 px, le menu de 12 entrées
  // sortait par le bas. Il tient dans la place laissée par la fenêtre et
  // défile au besoin.
  it("le menu « … » tient dans la fenêtre", async () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    await act(async () => {});
    const trigger = screen.getByRole("button", { name: "More actions" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(menu.className).toContain(
      "max-h-(--radix-dropdown-menu-content-available-height)",
    );
    expect(menu.className).toContain("overflow-y-auto");
  });

  it("le menu « … » s'ouvre au clavier et range toutes les actions", async () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    await act(async () => {});
    const trigger = screen.getByRole("button", { name: "More actions" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    const items = [
      ...menu.querySelectorAll("[role=menuitem], [role=menuitemradio]"),
    ].map((item) => item.textContent);
    expect(items).toEqual([
      "Regenerate",
      "Regenerate with an instruction…",
      "Diagram",
      "Whiteboard",
      "Process",
      "Org chart",
      "Flow",
      "Edit the sketch",
      "Keep the sketch only",
    ]);
    expect(
      screen.getByText("Style", { selector: "[role=menu] *" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Type", { selector: "[role=menu] *" }),
    ).toBeTruthy();
  });

  // QA 0.10.0-13 : comme le menu, la consigne rend le focus au bouton « … ».
  it("la consigne fermée par Échap rend le focus au bouton « … »", async () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    fireEvent.click(await fromMore("Regenerate with an instruction…"));
    const field = await screen.findByRole("textbox", {
      name: "What should change?",
    });
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "What should change?" }),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "More actions" }),
      ),
    );
  });

  it("la consigne envoyée rend le focus au bouton « … »", async () => {
    mocks.regenerateDiagram.mockResolvedValue(NEXT);
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    fireEvent.click(await fromMore("Regenerate with an instruction…"));
    const field = await screen.findByRole("textbox", {
      name: "What should change?",
    });
    fireEvent.change(field, { target: { value: "Ajoute le fournil." } });
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "More actions" }),
      ),
    );
  });

  // QA 0.10.0-14 (D1) : update() recrée la vue du nœud ; le pied est
  // remonté et un drapeau tenu dans le composant se perdait.
  function NodeView({ initial }: { initial: Record<string, unknown> }) {
    const [attrs, setAttrs] = useState(initial);
    return (
      <div key={String(attrs.attachmentId)}>
        <Footer
          attrs={attrs}
          update={(next) => setAttrs((a) => ({ ...a, ...next }))}
        />
      </div>
    );
  }

  async function sendInstruction() {
    let resolve: (value: unknown) => void = () => {};
    mocks.regenerateDiagram.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    render(
      <>
        <input aria-label="ailleurs" />
        <NodeView initial={DIAGRAM} />
      </>,
    );
    fireEvent.click(await fromMore("Regenerate with an instruction…"));
    const field = await screen.findByRole("textbox", {
      name: "What should change?",
    });
    fireEvent.change(field, { target: { value: "Ajoute le fournil." } });
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    await screen.findByText("Tidying up the diagram…");
    return resolve;
  }

  it("la consigne rend le focus au « … » du pied recréé après la mise au propre", async () => {
    const resolve = await sendInstruction();
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => {
      resolve(NEXT);
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "More actions" }),
      ),
    );
  });

  // La vue du nœud peut être recréée après le retour du pied : le « … »
  // retiré repasse le focus au suivant.
  it("rend aussi le focus quand la vue est recréée après le retour du pied", async () => {
    const resolve = await sendInstruction();
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => {
      setCleanupState("s", "dessin-1.png", null);
    });
    await act(async () => {
      resolve(NEXT);
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "More actions" }),
      ),
    );
  });

  it("ne vole pas le focus parti ailleurs pendant la mise au propre", async () => {
    const resolve = await sendInstruction();
    const elsewhere = screen.getByRole("textbox", { name: "ailleurs" });
    elsewhere.focus();
    await act(async () => {
      setCleanupState("s", "dessin-1.png", null);
    });
    expect(document.activeElement).toBe(elsewhere);
    await act(async () => {
      resolve(NEXT);
    });
    await screen.findByRole("button", { name: "More actions" });
    await act(async () => {});
    expect(document.activeElement).toBe(elsewhere);
  });

  // QA 0.10.0-15 (D2) : le clip-path squircle du bouton rogne un anneau
  // tracé à l'extérieur ; celui du pied est tracé à l'intérieur.
  it("trace l'anneau de focus de « Modifier » et « … » dans le bouton", async () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    for (const name of ["Edit the diagram", "More actions"]) {
      const button = await screen.findByRole("button", { name });
      expect(button.className).toContain("focus-visible:-outline-offset-2");
      expect(button.className).not.toContain("focus-visible:outline-offset-2");
    }
  });

  it("Échap ferme le menu sans quitter la note", async () => {
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    await act(async () => {});
    fireEvent.keyDown(screen.getByRole("button", { name: "More actions" }), {
      key: "Enter",
    });
    const menu = await screen.findByRole("menu");
    // Le raccourci global de la note ignore ce qui vient d'un consommateur
    // d'Échap (useMainShortcuts).
    expect(menu.closest("[data-escape-consumer]")).not.toBeNull();
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});

// Édition directe du schéma (issue 983, spec validée par William).
describe("édition directe du schéma", () => {
  it("« Edit the diagram » l'ouvre sur place ; Terminer enregistre en un pas annulable", async () => {
    mocks.saveEditedDiagram.mockResolvedValue(NEXT);
    const update = vi.fn();
    const hideImage = vi.fn();
    render(<Footer attrs={DIAGRAM} update={update} hideImage={hideImage} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Edit the diagram" }));
    await screen.findByText("terminer l'édition");
    expect(hideImage).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByText("terminer l'édition"));
    await waitFor(() => expect(update).toHaveBeenCalledWith(NEXT));
    expect(update.mock.calls[0]).toHaveLength(1);
    expect(mocks.saveEditedDiagram).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        file: loaded,
        scene: { edited: true },
        edits: { renamed: {}, removed: ["n0"] },
        sketch: {
          attachmentId: "dessin-1.png",
          sceneId: "dessin-1.scene.json",
        },
      }),
    );
    expect(hideImage).toHaveBeenLastCalledWith(false);
  });

  it("le double clic sur le schéma l'ouvre aussi ; Annuler le referme sans rien changer", async () => {
    const update = vi.fn();
    const hideImage = vi.fn();
    const { rerender } = render(
      <Footer
        attrs={DIAGRAM}
        update={update}
        hideImage={hideImage}
        editRequest={0}
      />,
    );
    await act(async () => {});
    expect(screen.queryByText("terminer l'édition")).toBeNull();
    rerender(
      <Footer
        attrs={DIAGRAM}
        update={update}
        hideImage={hideImage}
        editRequest={1}
      />,
    );
    fireEvent.click(await screen.findByText("annuler l'édition"));
    expect(screen.queryByText("terminer l'édition")).toBeNull();
    expect(hideImage).toHaveBeenLastCalledWith(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("« Régénérer » réapplique les retouches du schéma", async () => {
    loaded = { ...file(["croquis"]), edits: { renamed: {}, removed: ["n0"] } };
    mocks.regenerateDiagram.mockResolvedValue(NEXT);
    render(<Footer attrs={DIAGRAM} update={vi.fn()} />);
    await act(async () => {});
    fireEvent.click(await fromMore("Regenerate"));
    await waitFor(() => expect(mocks.regenerateDiagram).toHaveBeenCalled());
    expect(mocks.regenerateDiagram.mock.calls[0][1].edits).toEqual({
      renamed: {},
      removed: ["n0"],
    });
  });
});
