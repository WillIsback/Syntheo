import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// L'export PNG (canvas réel) est hors de portée de jsdom.
vi.mock("./export-png", () => ({
  exportSketchPng: async () => new Uint8Array([1]),
}));

import { SKETCH_LINE_HEIGHT } from "../sketch/render";
import type { SketchScene } from "../sketch/scene";
import { DrawingSurface } from "./drawing-surface";

// Issue 991 : texte sur plusieurs lignes. Entrée passe à la ligne ;
// Ctrl+Entrée ou un clic ailleurs valide ; Échap annule.
beforeEach(() => {
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({
    left: 0,
    top: 0,
    width: 680,
    height: 300,
  } as DOMRect);
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ONE_BOX: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    { id: "a", type: "rect", ink: "green", x: 20, y: 40, w: 100, h: 60 },
  ],
};

function open() {
  const onFinish = vi.fn();
  const { container } = render(
    <DrawingSurface
      initialScene={ONE_BOX}
      onFinish={onFinish}
      onCancel={vi.fn()}
    />,
  );
  const canvas = container.querySelector("canvas")!;
  fireEvent.doubleClick(canvas, { clientX: 70, clientY: 70 });
  const input = screen.getByRole("textbox", { name: "Text" });
  return { container, input, onFinish };
}

describe("texte sur plusieurs lignes dans le croquis", () => {
  it("la saisie accepte plusieurs lignes et Entrée ne valide pas", () => {
    const { input } = open();
    expect(input.tagName).toBe("TEXTAREA");
    fireEvent.change(input, { target: { value: "Livraison" } });
    const notPrevented = fireEvent.keyDown(input, { key: "Enter" });
    expect(notPrevented).toBe(true);
    expect(screen.getByRole("textbox", { name: "Text" })).toBe(input);
  });

  it("Ctrl+Entrée valide le texte tel quel, sur deux lignes", async () => {
    const { container, input, onFinish } = open();
    fireEvent.change(input, {
      target: { value: "Livraison le mardi\net le vendredi" },
    });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
    expect(document.activeElement).toBe(
      container.querySelector("[data-drawing-surface]"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Finish drawing" }));
    await waitFor(() => expect(onFinish).toHaveBeenCalled());
    const { scene } = onFinish.mock.calls[0]![0] as { scene: SketchScene };
    const text = scene.elements.find((e) => e.type === "text");
    expect(text).toMatchObject({
      text: "Livraison le mardi\net le vendredi",
      h: 2 * SKETCH_LINE_HEIGHT,
    });
  });

  it("l'aide indique Ctrl+Entrée pendant la saisie", () => {
    open();
    expect(screen.getByText(/Ctrl\+Enter/)).toBeTruthy();
  });
});
