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

import type { SketchScene } from "../sketch/scene";
import { DrawingSurface } from "./drawing-surface";

// Issue 989 : une poignée au coin bas-droit agrandit la largeur, jusqu'à la
// largeur de la note, et la hauteur ; le dessin ne bouge pas.
const NOTE_WIDTH = 1000;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-note") ? NOTE_WIDTH : 0;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BOX: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    { id: "a", type: "rect", ink: "green", x: 20, y: 40, w: 600, h: 200 },
  ],
};

function open(padding = 0, scene: SketchScene = BOX) {
  const onFinish = vi.fn();
  render(
    <div data-note="" style={{ padding: `0 ${padding}px` }}>
      <DrawingSurface
        initialScene={scene}
        onFinish={onFinish}
        onCancel={vi.fn()}
      />
    </div>,
  );
  const handle = screen.getByRole("button", { name: "Resize drawing" });
  return { onFinish, handle };
}

async function finished(onFinish: ReturnType<typeof vi.fn>) {
  fireEvent.click(screen.getByRole("button", { name: "Finish drawing" }));
  await waitFor(() => expect(onFinish).toHaveBeenCalled());
  return (onFinish.mock.calls[0]![0] as { scene: SketchScene }).scene;
}

function drag(handle: HTMLElement, dx: number, dy: number) {
  fireEvent.pointerDown(handle, { button: 0, clientX: 500, clientY: 500 });
  fireEvent.pointerMove(window, { clientX: 500 + dx, clientY: 500 + dy });
  fireEvent.pointerUp(window, { clientX: 500 + dx, clientY: 500 + dy });
}

describe("poignée de coin du cadre de dessin", () => {
  it("agrandit largeur et hauteur ; le dessin garde ses coordonnées", async () => {
    const { onFinish, handle } = open();
    drag(handle, 120, 80);
    const scene = await finished(onFinish);
    expect(scene.width).toBe(800);
    expect(scene.height).toBe(380);
    expect(scene.elements[0]).toMatchObject({ x: 20, y: 40, w: 600, h: 200 });
  });

  it("ne dépasse pas la largeur de la note", async () => {
    const { onFinish, handle } = open();
    drag(handle, 900, 0);
    const scene = await finished(onFinish);
    expect(scene.width).toBe(NOTE_WIDTH - 2);
  });

  it("ne rogne pas le dessin en rétrécissant", async () => {
    const { onFinish, handle } = open();
    drag(handle, -400, -250);
    const scene = await finished(onFinish);
    expect(scene.width).toBeGreaterThanOrEqual(620);
    expect(scene.height).toBeGreaterThanOrEqual(240);
  });

  it("se règle aussi au clavier, par pas de 20 px", async () => {
    const { onFinish, handle } = open();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    const scene = await finished(onFinish);
    expect(scene.width).toBe(720);
    expect(scene.height).toBe(320);
  });

  // QA 0.10.0-13 : clientWidth compte le remplissage de la note ; le cadre,
  // borné par la zone de contenu, réduisait alors le canvas à l'écran.
  it("ne dépasse pas la zone de contenu d'une note à remplissage", async () => {
    const { onFinish, handle } = open(12);
    drag(handle, 900, 0);
    const scene = await finished(onFinish);
    expect(scene.width).toBe(NOTE_WIDTH - 24 - 2);
  });

  // QA 0.10.0-13 : à la taille minimale, le trait des bords droit et bas
  // n'est pas rogné, et la poignée (24 px, à 4 px du coin) ne couvre pas
  // le coin de la boîte.
  it("garde une marge autour du dessin à la taille minimale", async () => {
    const { onFinish, handle } = open(0, {
      ...BOX,
      elements: [
        { id: "a", type: "rect", ink: "green", x: 20, y: 40, w: 600, h: 260 },
      ],
    });
    drag(handle, -400, -250);
    const scene = await finished(onFinish);
    expect(scene.width).toBeGreaterThanOrEqual(620 + 28);
    expect(scene.height).toBeGreaterThanOrEqual(300 + 28);
  });

  // QA 0.10.0-14 (D2) : un cadre neuf dans une note étroite (674 px pendant
  // l'écoute) prend la largeur du contenu, sans réduction CSS du canvas.
  it("un cadre neuf ne dépasse pas la zone de contenu de la note", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.hasAttribute("data-note") ? 674 : 0;
      },
    );
    const { container } = render(
      <div data-note="">
        <DrawingSurface
          initialScene={null}
          onFinish={vi.fn()}
          onCancel={vi.fn()}
        />
      </div>,
    );
    const frame = container.querySelector("[data-note] > div") as HTMLElement;
    expect(frame.style.maxWidth).toBe("674px");
    // Le canvas garde le rapport largeur / hauteur de la scène, à l'échelle 1.
    expect(container.innerHTML).toContain("aspect-ratio: 672 / 300");
  });
});

// QA 0.10.0-15 (D1) : WebKit arrondit au 1/64 la hauteur tirée de
// l'aspect-ratio (672 × 299,984375 pour 672 × 300) ; les points de la
// scène restent entiers, comme hors écoute.
describe("coordonnées de la scène", () => {
  it("restent entières quand le canvas diffère d'une fraction de pixel", async () => {
    vi.spyOn(
      HTMLCanvasElement.prototype,
      "getBoundingClientRect",
    ).mockReturnValue({
      left: 0,
      top: 0,
      width: 672,
      height: 299.984375,
    } as DOMRect);
    HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
    const onFinish = vi.fn();
    const { container } = render(
      <div data-note="">
        <DrawingSurface
          initialScene={{ version: 1, width: 672, height: 300, elements: [] }}
          onFinish={onFinish}
          onCancel={vi.fn()}
        />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rectangle" }));
    const canvas = container.querySelector("canvas")!;
    fireEvent.pointerDown(canvas, {
      button: 0,
      clientX: 40,
      clientY: 60,
      pointerId: 1,
    });
    fireEvent.pointerMove(canvas, { clientX: 160, clientY: 150, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 160, clientY: 150, pointerId: 1 });
    const scene = await finished(onFinish);
    expect(scene.elements[0]).toMatchObject({ x: 40, y: 60, w: 120, h: 90 });
  });
});

// QA 0.10.0-16 (C1) : enregistrer le croquis depuis « Mes notes » garde la
// liste des ajouts refusés ; sinon un ajout supprimé reviendrait au
// Régénérer suivant.
describe("scène enregistrée", () => {
  it("garde les ajouts refusés du croquis rouvert", async () => {
    const onFinish = vi.fn();
    render(
      <div data-note="">
        <DrawingSurface
          initialScene={{ ...BOX, declined: ["Douane"] }}
          onFinish={onFinish}
          onCancel={vi.fn()}
        />
      </div>,
    );
    const scene = await finished(onFinish);
    expect(scene.declined).toEqual(["Douane"]);
  });
});
