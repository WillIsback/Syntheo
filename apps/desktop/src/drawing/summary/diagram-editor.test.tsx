import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("~/shared/config", () => ({ useConfigValue: () => "syntheo" }));
vi.mock("../diagram/draw-scene", () => ({ drawScene: vi.fn() }));

import { targetKey } from "../diagram/edit-scene";
import { visualOrder } from "../diagram/edit-session";
import { textStyle } from "../diagram/paint";
import type { LayoutOptions } from "../layout/common";
import { LAYOUT_FIXTURES } from "../layout/fixtures";
import { layoutDiagram } from "../layout/layout";
import { DiagramEditor } from "./diagram-editor";
import type { DiagramFile } from "./diagram-file";

// Édition directe du schéma (issue 983) : barre Défaire, Refaire, Annuler,
// Terminer ; Échap ne termine pas ; clavier : Tab, Suppr, F2, flèches.
const options: LayoutOptions = {
  measureLabel: (t) => t.length * 7.6,
  measureSub: (t) => t.length * 6.6,
  measureLink: (t) => t.length * 6.2,
  text: textStyle("geist"),
};

const model = LAYOUT_FIXTURES["c1-pilote"]!;
let file: DiagramFile;

beforeAll(async () => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  file = {
    version: 1,
    model,
    scene: await layoutDiagram(model, options),
    look: { style: "diagramme", labelFont: "geist" },
  };
});

afterEach(() => cleanup());

function renderEditor() {
  const onFinish = vi.fn();
  const onCancel = vi.fn();
  render(
    <I18nProvider i18n={i18n}>
      <DiagramEditor
        file={file}
        options={options}
        onFinish={onFinish}
        onCancel={onCancel}
      />
    </I18nProvider>,
  );
  const surface = screen.getByRole("application");
  return { onFinish, onCancel, surface };
}

describe("DiagramEditor", () => {
  it("Échap ne termine ni n'annule", () => {
    const { onFinish, onCancel, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Escape" });
    expect(onFinish).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("Tab puis Suppr retire le premier élément, Terminer rend la scène et les retouches", () => {
    const { onFinish, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const first = visualOrder(file.scene)[0]!;
    const result = onFinish.mock.calls[0]![0];
    expect(result.edits.removed).toContain(targetKey(first));
  });

  it("Défaire revient en arrière ; Terminer sans changement annule", () => {
    const { onFinish, onCancel, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "ArrowRight", shiftKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onFinish).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it("F2 ouvre le nom de la boîte ; Ctrl+Entrée renomme", async () => {
    const { onFinish, surface } = renderEditor();
    const order = visualOrder(file.scene);
    const at = order.findIndex((t) => t.kind === "node");
    const node = order[at]!;
    for (let i = 0; i <= at; i++) fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "F2" });
    const input = screen.getByRole("textbox", { name: "Label" });
    fireEvent.change(input, { target: { value: "Postes du pilote" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const result = onFinish.mock.calls[0]![0];
    const renamed = result.scene.nodes.find(
      (n: { id: string }) => node.kind === "node" && n.id === node.id,
    );
    expect(renamed.label).toBe("Postes du pilote");
  });

  // Issue 991 : un libellé peut tenir sur plusieurs lignes.
  it("Entrée passe à la ligne dans le nom ; le libellé garde ses lignes", async () => {
    const { onFinish, surface } = renderEditor();
    const order = visualOrder(file.scene);
    const at = order.findIndex((t) => t.kind === "node");
    const node = order[at]!;
    for (let i = 0; i <= at; i++) fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "F2" });
    const input = screen.getByRole("textbox", { name: "Label" });
    expect(input.tagName).toBe("TEXTAREA");
    // QA 0.10.0-12 (point 3) : l'aide est dans la barre, jamais rognée.
    expect(
      within(
        screen.getByRole("toolbar", { name: "Diagram editing" }),
      ).getByText(/Ctrl\+Enter or click outside/),
    ).toBeTruthy();
    expect(input.closest("form")!.textContent).not.toMatch(/Ctrl\+Enter/);
    fireEvent.change(input, { target: { value: "Postes\ndu pilote" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
    expect(screen.getByRole("textbox", { name: "Label" })).toBe(input);
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const result = onFinish.mock.calls[0]![0];
    const renamed = result.scene.nodes.find(
      (n: { id: string }) => node.kind === "node" && n.id === node.id,
    );
    expect(renamed.label).toBe("Postes\ndu pilote");
  });

  // QA 0.10.0-12 (KO-2) : « clic ailleurs : valider ».
  describe("renommage validé hors du champ", () => {
    const startRename = (surface: HTMLElement) => {
      const order = visualOrder(file.scene);
      const at = order.findIndex((t) => t.kind === "node");
      const node = order[at]!;
      for (let i = 0; i <= at; i++) fireEvent.keyDown(surface, { key: "Tab" });
      fireEvent.keyDown(surface, { key: "F2" });
      const input = screen.getByRole("textbox", { name: "Label" });
      fireEvent.change(input, { target: { value: "Postes du pilote" } });
      return { input, id: node.kind === "node" ? node.id : "" };
    };
    const label = (onFinish: ReturnType<typeof vi.fn>, id: string) =>
      onFinish.mock.calls[0]![0].scene.nodes.find(
        (n: { id: string }) => n.id === id,
      ).label;

    it("un clic dans la note (perte du focus) valide le renommage", async () => {
      const { onFinish, surface } = renderEditor();
      const { input, id } = startRename(surface);
      await act(async () => {
        fireEvent.blur(input, { relatedTarget: document.body });
      });
      expect(screen.queryByRole("textbox", { name: "Label" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(label(onFinish, id)).toBe("Postes du pilote");
    });

    it("« Terminer » valide d'abord un renommage en cours", () => {
      const { onFinish, onCancel, surface } = renderEditor();
      const { id } = startRename(surface);
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(onCancel).not.toHaveBeenCalled();
      expect(label(onFinish, id)).toBe("Postes du pilote");
    });

    it("Échap abandonne le renommage, même quand le champ perd le focus", async () => {
      const { onFinish, onCancel, surface } = renderEditor();
      const { input } = startRename(surface);
      await act(async () => {
        fireEvent.keyDown(input, { key: "Escape" });
        fireEvent.blur(input, { relatedTarget: surface });
      });
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(onFinish).not.toHaveBeenCalled();
      expect(onCancel).toHaveBeenCalled();
    });
  });

  it("Annuler abandonne la séance", () => {
    const { onFinish, onCancel, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
  });
});

// QA 0.10.0-9 (G1013), vrai pointeur et vrai clavier.
describe("DiagramEditor, retours de la QA 0.10.0-9", () => {
  const rect = HTMLCanvasElement.prototype.getBoundingClientRect;
  beforeAll(() => {
    // La scène s'affiche à l'échelle 1, en haut à gauche de la fenêtre.
    HTMLCanvasElement.prototype.getBoundingClientRect = function () {
      return {
        left: 0,
        top: 0,
        x: 0,
        y: 0,
        width: file.scene.width,
        height: file.scene.height,
        right: file.scene.width,
        bottom: file.scene.height,
        toJSON: () => ({}),
      } as DOMRect;
    };
  });
  afterAll(() => {
    HTMLCanvasElement.prototype.getBoundingClientRect = rect;
  });

  const center = (id: string) => {
    const b = file.scene.el[id]!;
    return { clientX: b.x + b.w / 2, clientY: b.y + b.h / 2 };
  };

  // D1 : le glisser natif du nœud image ne doit jamais partir.
  it("l'appui empêche le glisser natif ; un dragstart est annulé", () => {
    const { surface } = renderEditor();
    const pressed = fireEvent.pointerDown(surface, {
      button: 0,
      pointerId: 1,
      ...center("synthese"),
    });
    expect(pressed).toBe(false);
    expect(fireEvent.dragStart(surface)).toBe(false);
  });

  it("un glissé fini par la perte de capture est validé, et Terminer l'écrit", () => {
    const { onFinish, surface } = renderEditor();
    const from = center("synthese");
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, ...from });
    fireEvent.pointerMove(surface, {
      pointerId: 1,
      clientX: from.clientX + 30,
      clientY: from.clientY + 20,
    });
    fireEvent.lostPointerCapture(surface, { pointerId: 1 });
    expect(
      screen.getByRole("button", { name: "Undo" }).hasAttribute("disabled"),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const moved = onFinish.mock.calls[0]![0].scene.el["synthese"];
    expect(moved.x).toBe(file.scene.el["synthese"]!.x + 30);
  });

  // D2 : Échap reste dans l'éditeur, sur la surface comme dans la saisie.
  it("Échap est consommé : l'application ne revient pas à l'accueil", () => {
    const { surface } = renderEditor();
    expect(surface.closest("[data-escape-consumer]")).not.toBeNull();
    expect(fireEvent.keyDown(surface, { key: "Escape" })).toBe(false);
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "F2" });
    const input = screen.getByRole("textbox", { name: "Label" });
    expect(input.closest("[data-escape-consumer]")).not.toBeNull();
    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(false);
  });

  // D5 : focus visible, Tab sort vers la barre, Ctrl+Entrée termine.
  it("montre le focus au clavier", () => {
    const { surface } = renderEditor();
    // QA 0.10.0-11 (D5 bis) : une ombre posée sur la surface est peinte sous
    // le canvas qui la remplit. L'anneau est porté par un calque positionné,
    // placé après le canvas, au-dessus, et qui laisse passer le pointeur.
    const ring = surface.querySelector<HTMLElement>("[data-focus-ring]");
    expect(ring).not.toBeNull();
    const canvas = surface.querySelector("canvas")!;
    expect(
      canvas.compareDocumentPosition(ring!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(ring!.className).toMatch(/\babsolute\b/);
    expect(ring!.className).toMatch(/\binset-0\b/);
    expect(ring!.className).toMatch(/\bz-\d+\b/);
    expect(ring!.className).toContain("pointer-events-none");
    expect(ring!.className).toContain("group-focus-visible:ring-2");
    expect(ring!.className).toContain("ring-inset");
    expect(surface.className).toMatch(/\bgroup\b/);
    expect(surface.className).not.toContain("focus-visible:ring");
    expect(canvas.className).not.toMatch(/\b(absolute|relative|z-)/);
  });

  it("après le dernier élément, Tab passe à la barre", () => {
    const { surface } = renderEditor();
    const count = visualOrder(file.scene).length;
    for (let i = 0; i < count; i++) {
      expect(fireEvent.keyDown(surface, { key: "Tab" })).toBe(false);
    }
    fireEvent.keyDown(surface, { key: "Tab" });
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(screen.getByRole("toolbar").contains(document.activeElement)).toBe(
      true,
    );
  });

  it("Ctrl+Entrée termine", () => {
    const { onFinish, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "Delete" });
    fireEvent.keyDown(surface, { key: "Enter", ctrlKey: true });
    expect(onFinish).toHaveBeenCalled();
  });
});
