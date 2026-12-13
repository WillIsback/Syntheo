import { describe, expect, it, vi } from "vitest";

import { fileHandlerPlugin } from "./file-handler";

// Déplacer un dessin ou un schéma dans la note le clonait (retour de
// William, 2026-12-13) : WebKitGTK joint l'image en fichier au glisser
// interne, et ce greffon l'insérait comme un fichier déposé. Un glisser
// interne de ProseMirror (`view.dragging`) est laissé à ProseMirror, qui
// déplace le nœud.
describe("dépôt de fichiers", () => {
  it("laisse un glisser interne à ProseMirror", () => {
    const onDrop = vi.fn(() => true);
    const plugin = fileHandlerPlugin({ onDrop } as never);
    const file = new File([new Uint8Array([1])], "dessin.png", {
      type: "image/png",
    });
    const view = {
      dragging: { slice: {}, move: true },
      posAtCoords: () => ({ pos: 3 }),
    };
    const event = {
      dataTransfer: { files: [file], items: [] },
      clientX: 0,
      clientY: 0,
      preventDefault: vi.fn(),
    };
    const handled = plugin.props.handleDrop!.call(
      plugin,
      view as never,
      event as never,
      {} as never,
      true,
    );
    expect(handled).toBe(false);
    expect(onDrop).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("prend toujours un fichier venu de l'extérieur", () => {
    const onDrop = vi.fn(() => true);
    const plugin = fileHandlerPlugin({ onDrop } as never);
    const file = new File([new Uint8Array([1])], "photo.png", {
      type: "image/png",
    });
    const handled = plugin.props.handleDrop!.call(
      plugin,
      { dragging: null, posAtCoords: () => ({ pos: 3 }) } as never,
      {
        dataTransfer: { files: [file], items: [] },
        clientX: 0,
        clientY: 0,
        preventDefault: vi.fn(),
      } as never,
      {} as never,
      false,
    );
    expect(handled).toBe(true);
    expect(onDrop).toHaveBeenCalled();
  });
});
