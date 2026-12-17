import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Schéma dessiné en direct dans la synthèse (spec § 3.2) : la scène est
// redessinée aux couleurs du thème et de la palette, sur le PNG clair qui
// reste dessous ; fichier absent ou illisible, rien n'est posé.
const mocks = vi.hoisted(() => ({ palette: "cha" as unknown }));
vi.mock("~/shared/config", () => ({
  useConfigValue: () => mocks.palette,
}));

import { diagramColors } from "../diagram/colors";
import type { DiagramFile } from "./diagram-file";
import { createLiveDiagram } from "./live-diagram";

const FILE: DiagramFile = {
  version: 1,
  model: {
    type: "flux",
    title: "",
    direction: "droite",
    groups: [],
    nodes: [{ id: "a", label: "Postes", source: "croquis" }],
    links: [],
  },
  scene: {
    version: 1,
    type: "flux",
    title: "",
    style: null,
    width: 400,
    height: 120,
    groups: [],
    nodes: [
      {
        id: "a",
        label: "Postes",
        kind: "box",
        weight: "normal",
        origin: "croquis",
      },
    ],
    links: [],
    el: { a: { x: 20, y: 20, w: 140, h: 60, seed: 3 } },
  },
  look: { style: "diagramme", labelFont: "geist" },
};

function recorder() {
  const fills: string[] = [];
  const ctx = new Proxy(
    { strokeStyle: "", fillStyle: "", font: "" } as Record<string, unknown>,
    {
      get(target, key) {
        if (key === "fillRect" || key === "fill")
          return () => fills.push(String(target.fillStyle));
        if (key === "measureText")
          return (t: string) => ({ width: t.length * 7 });
        if (key in target) return target[key as string];
        return () => {};
      },
      set(target, key, value) {
        target[key as string] = value;
        return true;
      },
    },
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills };
}

let rec: ReturnType<typeof recorder>;
const onReady = vi.fn();

beforeEach(() => {
  // jsdom n'a pas Path2D (crayon de provenance).
  vi.stubGlobal(
    "Path2D",
    class {
      addPath() {}
    },
  );
  rec = recorder();
  onReady.mockClear();
  mocks.palette = "cha";
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    rec.ctx as never,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove("dark");
});

async function mount(load: (id: string) => Promise<DiagramFile | null>) {
  const Live = createLiveDiagram(load);
  const result = render(<Live sceneId="schema-1" onReady={onReady} />);
  await act(async () => {});
  return result;
}

describe("schéma vivant dans la synthèse", () => {
  it("redessine le schéma sur le fond sombre de la palette", async () => {
    document.documentElement.classList.add("dark");
    mocks.palette = "fuji";

    const { container } = await mount(async () => FILE);

    const canvas = container.querySelector("canvas")!;
    expect(canvas.dataset.diagramLive).toBe("dark");
    expect(rec.fills[0]).toBe(diagramColors("fuji", "dark").set.background);
    expect(onReady).toHaveBeenCalledWith(true);
  });

  it("ne pose rien quand le fichier du schéma est illisible", async () => {
    const { container } = await mount(async () => null);

    expect(container.querySelector("canvas")).toBeNull();
    expect(onReady).not.toHaveBeenCalledWith(true);
  });

  it("ne pose rien quand la lecture échoue", async () => {
    const { container } = await mount(() =>
      Promise.reject(new Error("disque")),
    );

    expect(container.querySelector("canvas")).toBeNull();
  });
});

// QA 0.10.0-19 (D1) : le canvas s'affiche pixel pour pixel. Sa hauteur CSS
// vaut sa hauteur interne divisée par la densité de l'écran, et non celle
// de l'image dessous (332,61 px pour 333 : une rangée perdue).
describe("schéma vivant pixel pour pixel", () => {
  for (const ratio of [1, 2]) {
    it(`hauteur CSS = hauteur interne / densité (${ratio})`, async () => {
      vi.stubGlobal("devicePixelRatio", ratio);
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(
        608,
      );
      const tall = {
        ...FILE,
        scene: { ...FILE.scene, width: 680, height: 372 },
      };

      const { container } = await mount(async () => tall);

      const canvas = container.querySelector("canvas")!;
      expect(canvas.height).toBe(Math.round(372 * (608 / 680) * ratio));
      expect(canvas.style.height).toBe(`${canvas.height / ratio}px`);
    });
  }
});
