import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./export-png", () => ({
  exportSketchPng: async () => new Uint8Array([1]),
}));

import { DrawingSurface } from "./drawing-surface";

afterEach(cleanup);

// QA 0.10.0-6 (G1010) : la barre flottante couvrait le haut du croquis ; un
// ajout posé là, ou un tracé qui y commence, était hors d'atteinte. La barre
// a sa propre bande, au-dessus de la zone de dessin : aucun point de la
// scène n'est sous elle.
describe("barre d'outils hors de la zone de dessin", () => {
  it("la barre ne recouvre pas le canevas", () => {
    const { container } = render(
      <DrawingSurface
        initialScene={null}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Drawing tools" });
    const canvas = container.querySelector("canvas")!;
    expect(toolbar.className).not.toMatch(/\babsolute\b/);
    // Le canevas et ce qui se place sur lui (saisie de texte, poignée)
    // vivent dans une zone qui ne contient pas la barre.
    const area = canvas.parentElement!;
    expect(area.contains(toolbar)).toBe(false);
    expect(
      toolbar.compareDocumentPosition(canvas) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("la zone de dessin garde les proportions du croquis", () => {
    const { container } = render(
      <DrawingSurface
        initialScene={{ version: 1, width: 680, height: 300, elements: [] }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const area = container.querySelector("canvas")!.parentElement!;
    expect(area.style.aspectRatio).toBe("680 / 300");
  });
});
