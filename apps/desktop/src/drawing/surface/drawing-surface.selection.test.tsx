import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DrawingSurface } from "./drawing-surface";

// Outil Sélection dans la surface (spec Dessin § 11.2) : V, clic, Suppr.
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

describe("sélection dans le cadre de dessin", () => {
  it("V choisit la Sélection ; un clic prend la boîte, Suppr la retire", () => {
    const onCancel = vi.fn();
    const { container } = render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "a",
              type: "rect",
              ink: "green",
              x: 20,
              y: 40,
              w: 100,
              h: 60,
            },
          ],
        }}
        onFinish={vi.fn()}
        onCancel={onCancel}
      />,
    );
    const root = container.querySelector("[data-drawing-surface]")!;
    fireEvent.keyDown(root, { key: "v" });
    expect(
      screen
        .getByRole("button", { name: "Select (V)" })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    const canvas = container.querySelector("canvas")!;
    fireEvent.pointerDown(canvas, {
      button: 0,
      clientX: 100,
      clientY: 90,
      pointerId: 1,
    });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    fireEvent.keyDown(root, { key: "Delete" });

    fireEvent.click(screen.getByRole("button", { name: "Finish drawing" }));
    expect(onCancel).toHaveBeenCalled();
  });

  // Alpha 0.10.0-3, retour de William : à la réouverture d'un croquis, la
  // Sélection est proposée d'abord ; un cadre neuf reste au Crayon.
  it("ouvre un croquis existant sur la Sélection, un cadre neuf sur le Crayon", () => {
    const pressed = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");
    render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "a",
              type: "rect",
              ink: "green",
              x: 20,
              y: 40,
              w: 100,
              h: 60,
            },
          ],
        }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(pressed("Select (V)")).toBe("true");
    cleanup();
    render(
      <DrawingSurface
        initialScene={null}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(pressed("Select (V)")).toBe("false");
  });

  // QA 0.10.0-4 (D1) : Échap dans un texte n'abandonne que la saisie ; il
  // est marqué consommé (defaultPrevented) pour que le raccourci global
  // Échap ne quitte pas la note. Le cadre reste ouvert.
  it("Échap dans un texte abandonne la saisie sans fermer le cadre", () => {
    const onFinish = vi.fn();
    const onCancel = vi.fn();
    const { container } = render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "a",
              type: "rect",
              ink: "green",
              x: 20,
              y: 40,
              w: 100,
              h: 60,
            },
          ],
        }}
        onFinish={onFinish}
        onCancel={onCancel}
      />,
    );
    const canvas = container.querySelector("canvas")!;
    fireEvent.doubleClick(canvas, { clientX: 70, clientY: 70 });
    const input = screen.getByRole("textbox", { name: "Text" });
    fireEvent.change(input, { target: { value: "Siège" } });

    const notPrevented = fireEvent.keyDown(input, { key: "Escape" });

    expect(notPrevented).toBe(false);
    expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
    expect(onFinish).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(container.querySelector("[data-drawing-surface]")).not.toBeNull();
  });
});
