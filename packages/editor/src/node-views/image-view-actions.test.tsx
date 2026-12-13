import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Copier ou enregistrer un croquis ou un schéma en image (spec Dessin
// § 11.4) : l'application fournit les actions ; la vue les place sur les
// images de dessin seulement, et dit quand le pointeur les survole.
vi.mock("@handlewithcare/react-prosemirror", () => ({
  useEditorEventCallback: (callback: unknown) => callback,
  useIsNodeSelected: () => false,
  useStopEvent: () => {},
}));

import { DrawingEditorContext, type DrawingEditing } from "./drawing-editor";
import { ResizableImageView } from "./image-view";

function Actions({
  attrs,
  visible,
}: {
  attrs: Record<string, unknown>;
  visible: boolean;
}) {
  return (
    <button type="button" data-visible={String(visible)}>
      actions {String(attrs.attachmentId)}
    </button>
  );
}

function view(attrs: Record<string, unknown>) {
  const editing: DrawingEditing = { caption: "Dessin", Actions };
  const nodeProps = {
    node: { attrs: { editorWidth: 80, src: "asset://x.png", ...attrs } },
    getPos: () => 4,
  } as never;
  return (
    <DrawingEditorContext.Provider value={editing}>
      <ResizableImageView nodeProps={nodeProps} />
    </DrawingEditorContext.Provider>
  );
}

afterEach(cleanup);

describe("actions d'image d'un dessin", () => {
  it("sont proposées sur un croquis et sur un schéma, visibles au survol", () => {
    const { container } = render(
      view({ attachmentId: "dessin-1.png", drawingSceneId: "s1" }),
    );
    const button = screen.getByRole("button", { name: "actions dessin-1.png" });
    expect(button.dataset.visible).toBe("false");
    fireEvent.mouseEnter(container.querySelector("img")!.parentElement!);
    expect(button.dataset.visible).toBe("true");

    cleanup();
    render(view({ attachmentId: "schema-1.png", diagramSceneId: "d1" }));
    expect(
      screen.getByRole("button", { name: "actions schema-1.png" }),
    ).toBeTruthy();
  });

  it("ne sont pas proposées sur une image ordinaire", () => {
    render(view({ attachmentId: "photo.png" }));
    expect(screen.queryByRole("button", { name: /actions/ })).toBeNull();
  });
});
