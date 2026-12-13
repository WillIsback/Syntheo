import { afterEach, describe, expect, it, vi } from "vitest";

import { benchScene } from "../diagram/bench-scene";
import { parseDiagramScene, type DiagramScene } from "../diagram/scene";
import { renderDiagramPng } from "./diagram-file";

// Décision de William (QA de l'alpha 0.10.0-3) : l'image du schéma, copiée
// ou enregistrée en PNG ou en JPEG, est sur fond blanc #FFFFFF quel que soit
// le thème (elle avait le fond crème 251,250,244 du thème clair).
afterEach(() => vi.restoreAllMocks());

describe("image du schéma", () => {
  it("peint le fond en blanc, coins compris", async () => {
    globalThis.Path2D ??= class {} as unknown as typeof Path2D;
    const fills: {
      style: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }[] = [];
    const state: Record<string, unknown> = { fillStyle: "" };
    const ctx = new Proxy(state, {
      get(target, key) {
        if (key in target) return target[key as string];
        if (key === "fillRect") {
          return (x: number, y: number, w: number, h: number) =>
            fills.push({ style: String(target.fillStyle), x, y, w, h });
        }
        if (key === "measureText") {
          return (text: string) => ({ width: text.length * 7 });
        }
        return () => {};
      },
      set(target, key, value) {
        target[key as string] = value;
        return true;
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as never,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (callback) => callback(new Blob([new Uint8Array([1])])),
    );
    const scene = parseDiagramScene(benchScene).data as DiagramScene;
    await renderDiagramPng(
      scene,
      { style: "diagramme", labelFont: "kalam" } as never,
      "cha",
      { kicker: "Schéma", legendSketch: "", legendAdded: "" },
    );
    const background = fills[0]!;
    expect(background).toMatchObject({ x: 0, y: 0 });
    expect(background.w).toBe(scene.width);
    expect(background.h).toBe(scene.height);
    expect(background.style.toLowerCase()).toBe("#ffffff");
  });
});
