import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("~/shared/config", () => ({ useConfigValue: () => "syntheo" }));
vi.mock("../diagram/draw-scene", () => ({ drawScene: vi.fn() }));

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

  it("Tab puis Suppr retire la boîte, Terminer rend la scène et les retouches", () => {
    const { onFinish, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const first = model.nodes[0]!.id;
    const result = onFinish.mock.calls[0]![0];
    expect(result.scene.nodes.map((n: { id: string }) => n.id)).not.toContain(
      first,
    );
    expect(result.edits.removed).toContain(first);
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

  it("F2 ouvre le nom de la boîte ; Entrée renomme", async () => {
    const { onFinish, surface } = renderEditor();
    fireEvent.keyDown(surface, { key: "Tab" });
    fireEvent.keyDown(surface, { key: "F2" });
    const input = screen.getByRole("textbox", { name: "Label" });
    fireEvent.change(input, { target: { value: "Postes du pilote" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    const result = onFinish.mock.calls[0]![0];
    expect(result.scene.nodes[0].label).toBe("Postes du pilote");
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
