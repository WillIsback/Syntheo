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

import { inkColor } from "../sketch/ink";
import { SKETCH_LINE_HEIGHT } from "../sketch/render";
import type { SketchScene } from "../sketch/scene";
import {
  DrawingSurface,
  TEXT_EDIT_FALLBACK,
  textEditOffset,
} from "./drawing-surface";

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

// QA 0.10.0-21 (D-E) : un texte du croquis en modification garde son
// encre, sa place au rendu, prend le curseur en fin et s'élargit avec la
// saisie.
describe("texte en modification", () => {
  const RED_TEXT: SketchScene = {
    version: 1,
    width: 680,
    height: 300,
    elements: [
      {
        id: "t",
        type: "text",
        ink: "red",
        x: 100,
        y: 60,
        w: 150,
        h: 20,
        text: "Capacité du serveur ?",
      },
    ],
  };

  function edit() {
    const { container } = render(
      <DrawingSurface
        initialScene={RED_TEXT}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const root = container.querySelector("[data-drawing-surface]")!;
    fireEvent.keyDown(root, { key: "v" });
    const canvas = container.querySelector("canvas")!;
    fireEvent.doubleClick(canvas, { clientX: 120, clientY: 70 });
    return screen.getByRole("textbox", {
      name: "Text",
    }) as HTMLTextAreaElement;
  }

  it("s'écrit dans l'encre de l'élément", () => {
    const input = edit();
    const probe = document.createElement("span");
    probe.style.color = inkColor("red", "light");
    expect(input.style.color).toBe(probe.style.color);
    // Le curseur de saisie aussi (QA 0.10.0-22).
    expect(input.style.caretColor).toBe(probe.style.color);
  });

  it("met le curseur en fin de texte", () => {
    const input = edit();
    expect(input.selectionStart).toBe("Capacité du serveur ?".length);
    expect(input.selectionEnd).toBe("Capacité du serveur ?".length);
  });

  it("garde la place du texte au rendu", () => {
    const input = edit();
    expect(parseFloat(input.style.top)).toBeCloseTo(
      ((60 + TEXT_EDIT_FALLBACK) / 300) * 100,
      3,
    );
    expect(parseFloat(input.style.left)).toBeCloseTo((100 / 680) * 100, 3);
  });

  it("s'élargit avec la saisie, à la mesure de la police", () => {
    const measure = {
      font: "",
      measureText: (s: string) => ({ width: s.length * 10 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      new Proxy(measure, {
        get: (t, key) => (key in t ? t[key as keyof typeof t] : () => {}),
        set: () => true,
      }) as unknown as CanvasRenderingContext2D,
    );
    const input = edit();
    const longer = "Capacité du serveur ? 42 services";
    fireEvent.change(input, { target: { value: longer } });
    expect(parseFloat(input.style.width)).toBeGreaterThanOrEqual(
      longer.length * 10,
    );
  });
});

// QA 0.10.0-22 (D-W1) : le champ se place d'après la ligne de base, avec
// les métriques de la police dans le moteur qui l'affiche. Le canvas écrit
// à y + 2 (ligne de base « top ») ; le champ centre la police dans sa ligne
// de 20 px.
describe("décalage du champ de saisie", () => {
  it("Chromium (WebView2) : 1 px plus haut (métriques relevées)", () => {
    // Geist 16 px sous Chromium headless : « top » 3,625 sous le haut de la
    // police, ascendante 16, descendante 5. Mesuré : le champ à y tombait
    // 1 px sous le texte du canvas.
    expect(textEditOffset({ topAscent: 3.625, ascent: 16, descent: 5 })).toBe(
      -1,
    );
  });

  it("moteur où « top » est le haut de la police : 3 px plus bas (simulé)", () => {
    expect(textEditOffset({ topAscent: 0, ascent: 16, descent: 5 })).toBe(3);
  });

  it("place le champ avec le décalage mesuré", () => {
    const measure = {
      font: "",
      textBaseline: "alphabetic",
      measureText(this: { textBaseline: string }, s: string) {
        return this.textBaseline === "top"
          ? { width: s.length * 10, fontBoundingBoxAscent: 3.625 }
          : {
              width: s.length * 10,
              fontBoundingBoxAscent: 16,
              fontBoundingBoxDescent: 5,
            };
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      new Proxy(measure, {
        get: (t, key) => {
          const value = t[key as keyof typeof t];
          if (typeof value === "function") return value.bind(t);
          return key in t ? value : () => {};
        },
        set: (t, key, value) => {
          (t as Record<string | symbol, unknown>)[key] = value;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D,
    );
    const { container } = render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "t",
              type: "text",
              ink: "red",
              x: 100,
              y: 60,
              w: 150,
              h: 20,
              text: "Capacité du serveur ?",
            },
          ],
        }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.keyDown(container.querySelector("[data-drawing-surface]")!, {
      key: "v",
    });
    fireEvent.doubleClick(container.querySelector("canvas")!, {
      clientX: 120,
      clientY: 70,
    });
    const input = screen.getByRole("textbox", { name: "Text" });
    expect(parseFloat(input.style.top)).toBeCloseTo(((60 - 1) / 300) * 100, 3);
  });
});
