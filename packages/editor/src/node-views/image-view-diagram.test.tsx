import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Schéma mis au propre dans la synthèse (issue 758) : l'image qui porte
// `diagramSceneId` reçoit la couche du schéma, pas celle du croquis ; le
// pied de figure lit les attributs du nœud et les modifie par transaction ;
// sans réédition fournie, le double clic ne rouvre aucun dessin.
const dispatch = vi.fn();
let stopEvent: ((view: unknown, event: Event) => boolean) | undefined;
// La transaction elle-même est testée dans figure-attrs.test.ts (vrai
// ProseMirror, avec l'historique) ; ici, la vue la lui délègue.
vi.mock("./figure-attrs", () => ({
  setFigureAttrs: (
    _tr: unknown,
    pos: number,
    attrs: Record<string, unknown>,
    options?: { history?: boolean },
  ) =>
    options?.history === false
      ? { pos, attrs, meta: { addToHistory: false } }
      : { pos, attrs },
}));
vi.mock("@handlewithcare/react-prosemirror", () => ({
  useStopEvent: (callback: (view: unknown, event: Event) => boolean) => {
    stopEvent = callback;
  },
  useEditorEventCallback:
    (callback: (view: unknown, ...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      callback(
        {
          state: {
            tr: {
              setNodeMarkup: (pos: number, _: unknown, attrs: unknown) => {
                const tr = { pos, attrs };
                Object.defineProperty(tr, "setMeta", {
                  value: (key: string, value: unknown) => ({
                    pos,
                    attrs,
                    meta: { [key]: value },
                  }),
                });
                return tr;
              },
            },
          },
          dispatch,
        },
        ...args,
      ),
  useIsNodeSelected: () => false,
}));

import { AttachmentEditingContext } from "./attachment-resolver";
import { DrawingEditorContext, type DrawingEditing } from "./drawing-editor";
import { ResizableImageView } from "./image-view";

function Layer(name: string) {
  return function Layer({ sceneId }: { sceneId: string }) {
    return <canvas data-testid={name} data-scene={sceneId} />;
  };
}

function Footer({
  attrs,
  update,
}: {
  attrs: Record<string, unknown>;
  update: (attrs: Record<string, unknown>) => void;
}) {
  return (
    <button
      type="button"
      onClick={() =>
        update({
          attachmentId: attrs.sketchAttachmentId,
          diagramSceneId: null,
          sketchAttachmentId: null,
        })
      }
    >
      garder {String(attrs.sketchAttachmentId)}
    </button>
  );
}

function view(attrs: Record<string, unknown>, editing: DrawingEditing) {
  const nodeProps = {
    node: {
      attrs: {
        editorWidth: 80,
        src: "asset://localhost/schema.png",
        attachmentId: "schema-1.png",
        ...attrs,
      },
    },
    getPos: () => 4,
  } as never;
  return (
    <DrawingEditorContext.Provider value={editing}>
      <ResizableImageView nodeProps={nodeProps} />
    </DrawingEditorContext.Provider>
  );
}

const summary: DrawingEditing = {
  caption: "",
  Live: Layer("sketch"),
  Diagram: Layer("diagram"),
  Footer,
};

describe("ResizableImageView, schéma de la synthèse", () => {
  afterEach(() => {
    cleanup();
    dispatch.mockClear();
  });

  it("dessine le schéma plutôt que le croquis", () => {
    render(
      view(
        {
          diagramSceneId: "schema-1.scene.json",
          drawingSceneId: "dessin-1.scene.json",
          sketchAttachmentId: "dessin-1.png",
        },
        summary,
      ),
    );
    expect(screen.getByTestId("diagram").dataset.scene).toBe(
      "schema-1.scene.json",
    );
    expect(screen.queryByTestId("sketch")).toBeNull();
  });

  it("dessine le croquis tant qu'il n'est pas mis au propre", () => {
    render(view({ drawingSceneId: "dessin-1.scene.json" }, summary));
    expect(screen.getByTestId("sketch")).not.toBeNull();
    expect(screen.queryByTestId("diagram")).toBeNull();
  });

  it("laisse le pied de figure modifier le nœud", () => {
    render(
      view(
        {
          diagramSceneId: "schema-1.scene.json",
          sketchAttachmentId: "dessin-1.png",
        },
        summary,
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "garder dessin-1.png" }),
    );
    expect(dispatch).toHaveBeenCalledWith({
      pos: 4,
      attrs: expect.objectContaining({
        attachmentId: "dessin-1.png",
        diagramSceneId: null,
        sketchAttachmentId: null,
      }),
    });
  });

  it("ne rouvre aucun dessin au double clic sans réédition fournie", () => {
    render(view({ drawingSceneId: "dessin-1.scene.json" }, summary));
    fireEvent.doubleClick(document.querySelector("img")!.parentElement!);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("garde le nom des attributs du schéma dans le DOM", async () => {
    const { imageNodeSpec } = await import("./image-view");
    const dom = imageNodeSpec.toDOM!({
      attrs: {
        src: "s.png",
        diagramSceneId: "schema-1.scene.json",
        sketchAttachmentId: "dessin-1.png",
      },
    } as never) as [string, Record<string, string>];
    expect(dom[1]["data-diagram-scene-id"]).toBe("schema-1.scene.json");
    expect(dom[1]["data-sketch-attachment-id"]).toBe("dessin-1.png");
  });
});

// Alpha 0.10.0-3, retour de William : en écrivant dans un texte du croquis
// rouvert sous le schéma (« Modifier le croquis »), la touche « E » a
// remplacé le schéma sélectionné et s'est écrite dans la note. Les
// événements nés dans le pied de figure ne sont pas ceux de l'éditeur.
describe("pied de figure isolé de l'éditeur", () => {
  it("garde pour lui les touches et la saisie nées dans le pied", () => {
    function Typing() {
      return <input aria-label="texte du croquis" />;
    }
    render(
      view(
        { diagramSceneId: "schema-1", sketchAttachmentId: "croquis-1.png" },
        { Footer: Typing } as never,
      ),
    );
    const input = screen.getByLabelText("texte du croquis");
    const key = new KeyboardEvent("keypress", { key: "e", bubbles: true });
    input.dispatchEvent(key);
    expect(stopEvent?.(null, key)).toBe(true);
    const outside = new KeyboardEvent("keypress", { key: "e" });
    document.body.dispatchEvent(outside);
    expect(stopEvent?.(null, outside)).toBe(false);
  });
});

// Issue 973 : le pied de figure bascule l'image sur place vers une autre
// (le croquis d'origine), à la même largeur, puis revient au schéma.
describe("bascule sur place demandée par le pied de figure", () => {
  it("montre l'autre image à la place du schéma, puis revient", () => {
    let show: ((view: { src: string; alt: string } | null) => void) | undefined;
    function Toggle({
      showAlternate,
    }: {
      showAlternate?: (view: { src: string; alt: string } | null) => void;
    }) {
      show = showAlternate;
      return null;
    }
    render(
      view(
        { diagramSceneId: "schema-1", sketchAttachmentId: "croquis-1.png" },
        { Footer: Toggle, Diagram: Layer("schema") } as never,
      ),
    );
    expect(screen.getByTestId("schema")).toBeTruthy();
    act(() =>
      show!({ src: "asset://localhost/croquis-1.png", alt: "Original sketch" }),
    );
    expect(
      screen.getByRole("img", { name: "Original sketch" }).getAttribute("src"),
    ).toBe("asset://localhost/croquis-1.png");
    expect(screen.queryByTestId("schema")).toBeNull();
    const inside = new MouseEvent("mousedown", { bubbles: true });
    screen.getByTestId("zoomable-image").dispatchEvent(inside);
    expect(stopEvent?.(null, inside)).toBe(true);
    act(() => show!(null));
    expect(screen.getByTestId("schema")).toBeTruthy();
    expect(screen.queryByTestId("zoomable-image")).toBeNull();
  });
});

// QA de l'alpha 0.10.0-5 (point 1) : sur « Croquis », le schéma restait
// visible au-dessus, sa classe `hidden` perdant contre la règle
// `.prosemirror-image { display: block }` de l'éditeur. Style calculé, avec
// cette règle chargée.
describe("bascule : une seule image visible", () => {
  it("cache vraiment l'image du schéma, malgré la règle de l'éditeur", () => {
    const style = document.createElement("style");
    style.textContent = ".prosemirror-image { display: block; }";
    document.head.append(style);
    try {
      let show:
        | ((view: { src: string; alt: string } | null) => void)
        | undefined;
      function Toggle({
        showAlternate,
      }: {
        showAlternate?: (view: { src: string; alt: string } | null) => void;
      }) {
        show = showAlternate;
        return null;
      }
      const { container } = render(
        view(
          { diagramSceneId: "schema-1", sketchAttachmentId: "croquis-1.png" },
          { Footer: Toggle, Diagram: Layer("schema") } as never,
        ),
      );
      const main = container.querySelector("img.prosemirror-image")!;
      expect(getComputedStyle(main).display).toBe("block");
      act(() =>
        show!({
          src: "asset://localhost/croquis-1.png",
          alt: "Original sketch",
        }),
      );
      expect(getComputedStyle(main).display).toBe("none");
      const visible = [...container.querySelectorAll("img")].filter(
        (img) => getComputedStyle(img).display !== "none",
      );
      expect(visible.map((img) => img.getAttribute("alt"))).toEqual([
        "Original sketch",
      ]);
      act(() => show!(null));
      expect(getComputedStyle(main).display).toBe("block");
    } finally {
      style.remove();
    }
  });
});

// QA de l'alpha 0.10.0-3 : les poignées de redimensionnement gardaient un
// nom anglais ; l'application fournit les libellés traduits.
describe("libellés des poignées", () => {
  it("prend les libellés fournis par l'application", () => {
    const { container } = render(
      <AttachmentEditingContext.Provider value={true}>
        {view({ drawingSceneId: "s1" }, {
          labels: {
            resizeLeft: "Redimensionner par la gauche",
            resizeRight: "Redimensionner par la droite",
          },
        } as never)}
      </AttachmentEditingContext.Provider>,
    );
    fireEvent.mouseEnter(container.querySelector("img")!.parentElement!);
    expect(
      screen.getByRole("button", { name: "Redimensionner par la gauche" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Redimensionner par la droite" }),
    ).toBeTruthy();
  });
});

// Décision de William (QA 0.10.0-3) : une modification de croquis depuis la
// synthèse ne passe pas par l'historique (Ctrl Z ne la défait pas).
describe("modification hors historique", () => {
  it("pose les attributs sans entrée d'historique quand le pied le demande", () => {
    dispatch.mockClear();
    function Silent({
      update,
    }: {
      update: (
        attrs: Record<string, unknown>,
        options?: { history?: boolean },
      ) => void;
    }) {
      return (
        <button
          type="button"
          onClick={() => update({ alt: "x" }, { history: false })}
        >
          poser
        </button>
      );
    }
    render(view({ diagramSceneId: "d1" }, { Footer: Silent } as never));
    fireEvent.click(screen.getByRole("button", { name: "poser" }));
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ meta: { addToHistory: false } }),
    );
  });
});

// Édition directe du schéma (issue 983) : le double clic sur le schéma le
// signale au pied de figure, qui peut cacher l'image pendant l'édition.
describe("ResizableImageView, édition du schéma", () => {
  afterEach(() => cleanup());

  function EditFooter({
    editRequest,
    hideImage,
  }: {
    editRequest?: number;
    hideImage?: (hidden: boolean) => void;
  }) {
    return (
      <div>
        <span data-testid="requests">{String(editRequest ?? 0)}</span>
        <button type="button" onClick={() => hideImage?.(true)}>
          cacher
        </button>
      </div>
    );
  }

  const editable: DrawingEditing = {
    caption: "",
    Diagram: Layer("diagram"),
    Footer: EditFooter,
  };

  it("transmet le double clic sur le schéma au pied de figure", () => {
    const { container } = render(
      view(
        {
          diagramSceneId: "schema-1.scene.json",
          sketchAttachmentId: "dessin-1.png",
        },
        editable,
      ),
    );
    expect(screen.getByTestId("requests").textContent).toBe("0");
    fireEvent.doubleClick(container.querySelector("img")!);
    expect(screen.getByTestId("requests").textContent).toBe("1");
  });

  it("le pied de figure cache l'image pendant l'édition", () => {
    const { container } = render(
      view({ diagramSceneId: "schema-1.scene.json" }, editable),
    );
    fireEvent.click(screen.getByText("cacher"));
    const frame = container.querySelector("img")!.parentElement!;
    expect(frame.style.display).toBe("none");
    // QA 0.10.0-9 (D1) : pas de glisser natif du nœud pendant l'édition.
    expect(
      (container.firstElementChild as HTMLElement).getAttribute("draggable"),
    ).toBe("false");
  });
});
