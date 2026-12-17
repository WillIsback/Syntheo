import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Menu « Copier l'image », « Enregistrer en PNG… », « Enregistrer en JPEG… »
// posé sur un croquis ou un schéma (spec Dessin § 11.4).
const mocks = vi.hoisted(() => ({
  read: vi.fn(async () => new Uint8Array([1])),
  copy: vi.fn(async () => true),
  save: vi.fn(async () => "saved" as const),
}));
vi.mock("../frame/attachment-io", () => ({ readAttachmentBytes: mocks.read }));
vi.mock("./image-export", async (original) => ({
  ...(await original<typeof import("./image-export")>()),
  copyDrawingImage: mocks.copy,
  saveDrawingImage: mocks.save,
}));
vi.mock("./image-io", () => ({ copyIo: {}, saveIo: {} }));

import { createDrawingImageActions } from "./image-actions";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function openMenu(attrs: Record<string, unknown>) {
  const Actions = createDrawingImageActions("session-1");
  render(<Actions attrs={attrs} visible />);
  const trigger = screen.getByRole("button", { name: "Image actions" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  return screen;
}

describe("actions d'image d'un dessin", () => {
  it("copie le PNG de la pièce jointe", async () => {
    await openMenu({ attachmentId: "dessin-1.png", drawingSceneId: "s1" });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Copy image" }),
    );
    expect(mocks.copy).toHaveBeenCalledTimes(1);
    const read = (mocks.copy.mock.calls[0] as unknown[])[0] as () => unknown;
    await read();
    expect(mocks.read).toHaveBeenCalledWith("session-1", "dessin-1.png");
  });

  it("enregistre un schéma en JPEG, nommé « Diagram » et daté", async () => {
    await openMenu({ attachmentId: "schema-1.png", diagramSceneId: "d1" });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Save as JPEG…" }),
    );
    const [request] = mocks.save.mock.calls[0] as unknown as [
      { name: string; format: string },
    ];
    expect(request.format).toBe("jpg");
    expect(request.name).toMatch(/^Diagram \d{4}-\d{2}-\d{2}$/);
  });

  it("nomme « Sketch » un croquis enregistré en PNG", async () => {
    await openMenu({ attachmentId: "dessin-1.png", drawingSceneId: "s1" });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Save as PNG…" }),
    );
    const [request] = mocks.save.mock.calls[0] as unknown as [
      { name: string; format: string },
    ];
    expect(request).toMatchObject({ format: "png" });
    expect(request.name).toMatch(/^Sketch /);
  });
});

// QA 0.10.0-22 (D-H) : comme le menu du pied, il tient dans la fenêtre.
describe("menu des actions d'image", () => {
  it("tient dans la fenêtre", async () => {
    await openMenu({ attachmentId: "dessin-1.png", drawingSceneId: "s1" });
    const menu = await screen.findByRole("menu");
    expect(menu.className).toContain(
      "max-h-(--radix-dropdown-menu-content-available-height)",
    );
    expect(menu.className).toContain("overflow-y-auto");
  });
});
