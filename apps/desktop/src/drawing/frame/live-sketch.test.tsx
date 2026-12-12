import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inkColor } from "../sketch/ink";
import type { SketchScene } from "../sketch/scene";
import { createLiveSketch } from "./live-sketch";

// Croquis dessiné en direct dans la note (spec § 9.10) : la scène est
// redessinée aux couleurs du thème sur le PNG ; scène absente ou illisible,
// rien n'est posé et le PNG clair reste visible, sans erreur.

const scene: SketchScene = {
  version: 1,
  width: 400,
  height: 200,
  elements: [
    { id: "r1", type: "rect", ink: "green", x: 10, y: 10, w: 100, h: 60 },
  ],
} as SketchScene;

function recorder() {
  const strokes: string[] = [];
  const ctx = new Proxy(
    { strokeStyle: "", fillStyle: "" } as Record<string, unknown>,
    {
      get(target, key) {
        if (key === "stroke")
          return () => strokes.push(String(target.strokeStyle));
        if (key in target) return target[key as string];
        return () => {};
      },
      set(target, key, value) {
        target[key as string] = value;
        return true;
      },
    },
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes };
}

let rec: ReturnType<typeof recorder>;

beforeEach(() => {
  rec = recorder();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    rec.ctx as never,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark");
});

const onReady = vi.fn();

async function mount(
  load: (id: string) => Promise<SketchScene | null>,
  sceneId = "s1",
) {
  onReady.mockClear();
  const Live = createLiveSketch(load);
  const result = render(<Live sceneId={sceneId} onReady={onReady} />);
  await act(async () => {});
  return result;
}

describe("croquis vivant dans la note", () => {
  it("redessine la scène aux couleurs du thème sombre", async () => {
    document.documentElement.classList.add("dark");
    const { container } = await mount(async () => scene);
    const canvas = container.querySelector("canvas");
    expect(canvas?.dataset.drawingLive).toBe("dark");
    expect(rec.strokes).toContain(inkColor("green", "dark"));
    expect(rec.strokes).not.toContain(inkColor("green", "light"));
    expect(onReady).toHaveBeenLastCalledWith(true);
  });

  it("suit le passage au thème clair", async () => {
    document.documentElement.classList.add("dark");
    const { container } = await mount(async () => scene, "s2");
    await act(async () => {
      document.documentElement.classList.remove("dark");
    });
    expect(container.querySelector("canvas")?.dataset.drawingLive).toBe(
      "light",
    );
    expect(rec.strokes).toContain(inkColor("green", "light"));
  });

  it("ne pose rien si la scène manque : le PNG clair reste", async () => {
    const { container } = await mount(async () => null, "absente");
    expect(container.querySelector("canvas")).toBeNull();
    expect(onReady).not.toHaveBeenCalledWith(true);
  });

  it("ne pose rien et ne lève pas d'erreur si la lecture échoue", async () => {
    const error = vi.spyOn(console, "error");
    const { container } = await mount(async () => {
      throw new Error("illisible");
    }, "cassee");
    expect(container.querySelector("canvas")).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it("ne relit pas une scène déjà lue", async () => {
    const load = vi.fn(async () => scene);
    const Live = createLiveSketch(load);
    render(<Live sceneId="s3" onReady={onReady} />);
    await act(async () => {});
    cleanup();
    render(<Live sceneId="s3" onReady={onReady} />);
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);
  });
});
