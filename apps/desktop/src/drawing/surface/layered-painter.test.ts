import { describe, expect, it, vi } from "vitest";

import type { SketchElement } from "../sketch/scene";
import { createLayeredPainter } from "./layered-painter";

// Issue 965 : le cadre redessinait tout le croquis à chaque mouvement du
// pointeur (contours recalculés, canevas repeint), plusieurs fois par image.
// Mesuré en rendu logiciel, processeur ralenti ×4 : 13 à 53 ms par image
// selon la taille du croquis. Les traits terminés vont sur une couche fixe ;
// à chaque image, une seule fois, la couche est recopiée et seul le geste en
// cours est dessiné (2 à 3 ms, quelle que soit la taille du croquis).

const stroke = (id: string): SketchElement => ({
  id,
  type: "stroke",
  ink: "green",
  size: 2.2,
  points: [[0, 0, 0.5]],
});

function fakeCtx(name: string) {
  return {
    name,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D & { name: string };
}

function setup() {
  const frames: FrameRequestCallback[] = [];
  const layer = {
    canvas: { name: "layer" } as unknown as HTMLCanvasElement,
    ctx: fakeCtx("layer"),
  };
  const draw = vi.fn();
  const painter = createLayeredPainter({
    createLayer: () => layer,
    draw,
    requestFrame: (cb) => frames.push(cb),
  });
  const main = fakeCtx("main");
  const runFrame = () => frames.splice(0).forEach((cb) => cb(0));
  return { painter, main, layer, draw, frames, runFrame };
}

const drawnOn = (draw: ReturnType<typeof vi.fn>, name: string) =>
  draw.mock.calls.filter(([ctx]) => (ctx as { name: string }).name === name);

describe("rendu en deux couches du cadre de dessin", () => {
  it("ne dessine qu'une fois par image, et seulement le geste par-dessus la couche fixe", () => {
    const { painter, main, layer, draw, frames, runFrame } = setup();
    const elements = [stroke("a"), stroke("b"), stroke("c")];
    painter.setScene({
      ctx: main,
      width: 680,
      height: 300,
      ratio: 2,
      elements,
      mode: "light",
    });
    const draft = stroke("draft");

    for (let i = 0; i < 4; i++) painter.schedule(() => ({ draft }));
    expect(frames).toHaveLength(1);
    runFrame();

    expect(drawnOn(draw, "layer")).toHaveLength(1);
    expect(drawnOn(draw, "layer")[0]![1]).toEqual(elements);
    expect(drawnOn(draw, "main")).toHaveLength(1);
    expect(drawnOn(draw, "main")[0]![1]).toEqual([draft]);
    expect(main.drawImage).toHaveBeenCalledWith(layer.canvas, 0, 0);

    // Image suivante : la couche fixe n'est pas redessinée.
    painter.schedule(() => ({ draft }));
    runFrame();
    expect(drawnOn(draw, "layer")).toHaveLength(1);
    expect(drawnOn(draw, "main")).toHaveLength(2);
  });

  it("redessine la couche fixe quand le croquis change", () => {
    const { painter, main, draw, runFrame } = setup();
    const scene = {
      ctx: main,
      width: 680,
      height: 300,
      ratio: 2,
      mode: "light" as const,
    };
    painter.setScene({ ...scene, elements: [stroke("a")] });
    painter.schedule(() => ({}));
    runFrame();
    painter.setScene({ ...scene, elements: [stroke("a"), stroke("b")] });
    painter.schedule(() => ({}));
    runFrame();

    expect(
      drawnOn(draw, "layer").map(([, els]) => (els as SketchElement[]).length),
    ).toEqual([1, 2]);
  });

  it("met en surbrillance par-dessus la couche les éléments visés (gomme, accroche)", () => {
    const { painter, main, draw, runFrame } = setup();
    const elements = [stroke("a"), stroke("b")];
    painter.setScene({
      ctx: main,
      width: 680,
      height: 300,
      ratio: 2,
      elements,
      mode: "light",
    });
    painter.schedule(() => ({
      highlight: new Set(["b"]),
      highlightColor: "#0a0",
    }));
    runFrame();

    const [, drawn, options] = drawnOn(draw, "main")[0]!;
    expect(drawn).toEqual([elements[1]]);
    expect(options).toMatchObject({
      highlight: new Set(["b"]),
      highlightColor: "#0a0",
    });
  });

  // QA 0.10.0-20 (D-B) : le halo d'une flèche recouvrait son libellé
  // rattaché, peint dans la couche. Le libellé est repeint après elle.
  it("repeint par-dessus le halo le libellé rattaché à une flèche visée", () => {
    const { painter, main, draw, runFrame } = setup();
    const label: SketchElement = {
      id: "t",
      type: "text",
      ink: "black",
      x: 120,
      y: 80,
      text: "Audio et notes",
    };
    const arrow: SketchElement = {
      id: "f",
      type: "arrow",
      ink: "black",
      x1: 100,
      y1: 90,
      x2: 300,
      y2: 90,
      label: "t",
    };
    painter.setScene({
      ctx: main,
      width: 680,
      height: 300,
      ratio: 2,
      elements: [stroke("a"), label, arrow],
      mode: "light",
    });
    painter.schedule(() => ({
      highlight: new Set(["f"]),
      highlightColor: "#00f",
    }));
    runFrame();

    const [, drawn] = drawnOn(draw, "main")[0]!;
    expect(drawn).toEqual([arrow, label]);
  });

  // QA 0.10.0-21 (D-B bis) : le cadre pointillé d'une sélection multiple
  // rayait le libellé ; le libellé est repeint après le cadre.
  it("repeint le libellé rattaché après le cadre de sélection", () => {
    const { painter, main, draw, runFrame } = setup();
    const label: SketchElement = {
      id: "t",
      type: "text",
      ink: "black",
      x: 120,
      y: 80,
      text: "Audio et notes",
    };
    const arrow: SketchElement = {
      id: "f",
      type: "arrow",
      ink: "black",
      x1: 100,
      y1: 90,
      x2: 300,
      y2: 90,
      label: "t",
    };
    painter.setScene({
      ctx: main,
      width: 680,
      height: 300,
      ratio: 2,
      elements: [stroke("a"), label, arrow],
      mode: "light",
    });
    const order: string[] = [];
    draw.mockImplementation((_ctx, drawn: SketchElement[]) => {
      order.push(drawn.map((e) => e.id).join("+"));
    });
    painter.schedule(() => ({
      highlight: new Set(["f", "a"]),
      highlightColor: "#00f",
      decorate: () => order.push("cadre"),
    }));
    runFrame();

    expect(order.indexOf("cadre")).toBeGreaterThanOrEqual(0);
    expect(order.slice(order.indexOf("cadre") + 1)).toEqual(["t"]);
  });

  // QA 0.10.0-22 (point 3) : le libellé repeint au-dessus du halo était
  // aussi dans la couche fixe, donc peint deux fois et plus gras.
  for (const withFrame of [false, true]) {
    it(`peint une seule fois le libellé rattaché${withFrame ? ", avec le cadre" : ""}`, () => {
      const { painter, main, draw, runFrame } = setup();
      const label: SketchElement = {
        id: "t",
        type: "text",
        ink: "black",
        x: 120,
        y: 80,
        text: "Audio et notes",
      };
      const arrow: SketchElement = {
        id: "f",
        type: "arrow",
        ink: "black",
        x1: 100,
        y1: 90,
        x2: 300,
        y2: 90,
        label: "t",
      };
      painter.setScene({
        ctx: main,
        width: 680,
        height: 300,
        ratio: 2,
        elements: [stroke("a"), label, arrow],
        mode: "light",
      });
      painter.schedule(() => ({
        highlight: new Set(withFrame ? ["f", "a"] : ["f"]),
        highlightColor: "#00f",
        ...(withFrame ? { decorate: () => {} } : {}),
      }));
      runFrame();

      const times = draw.mock.calls
        .flatMap((call) => call[1] as SketchElement[])
        .filter((e) => e.id === "t").length;
      expect(times).toBe(1);
    });
  }

  it("pendant un glisser, sort de la couche fixe ce qui bouge et le dessine par-dessus, avec le cadre de sélection", () => {
    const { painter, main, draw, runFrame } = setup();
    const elements = [stroke("a"), stroke("b"), stroke("c")];
    painter.setScene({
      ctx: main,
      width: 680,
      height: 300,
      ratio: 2,
      elements,
      mode: "light",
      exclude: new Set(["b"]),
    });
    const moved = { ...stroke("b"), size: 3 };
    const decorate = vi.fn();
    painter.schedule(() => ({ extra: [moved], decorate }));
    runFrame();

    expect(drawnOn(draw, "layer")[0]![1]).toEqual([elements[0], elements[2]]);
    expect(drawnOn(draw, "main")[0]![1]).toEqual([moved]);
    expect(decorate).toHaveBeenCalledWith(main);
  });
});
