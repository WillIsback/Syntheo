import { afterEach, describe, expect, it, vi } from "vitest";

import { exportSketchPng } from "./export-png";

// Décision de William (QA 0.10.0-3), relevé de la QA 0.10.0-5 (point 2) : le
// croquis aussi, copié ou enregistré en PNG ou en JPEG, est sur fond blanc
// #FFFFFF (il gardait le papier 255,254,250, en clair comme en sombre).
afterEach(() => vi.restoreAllMocks());

describe("image du croquis", () => {
  it("peint le fond en blanc, coins compris", async () => {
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
    await exportSketchPng({
      version: 1,
      width: 680,
      height: 300,
      elements: [
        { id: "a", type: "rect", ink: "green", x: 20, y: 40, w: 100, h: 60 },
      ],
    });
    expect(fills[0]).toMatchObject({ style: "#ffffff", x: 0, y: 0 });
    // QA 0.10.0-6 : 300 × (1280 / 680) = 564,7 lignes, le canvas en a 565 ;
    // le papier couvre toute la dernière ligne (elle restait à alpha 180).
    const scale = 1280 / 680;
    expect(fills[0]!.w * scale).toBeGreaterThanOrEqual(1280);
    expect(fills[0]!.h * scale).toBeGreaterThanOrEqual(565);
  });
});
