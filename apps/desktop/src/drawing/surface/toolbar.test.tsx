import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DrawingToolbar } from "./toolbar";

afterEach(cleanup);

describe("barre d'outils du dessin", () => {
  it("garde « Terminer le dessin » sur une seule ligne", () => {
    render(
      <DrawingToolbar
        tool="pen"
        ink="green"
        mode="light"
        canUndo={false}
        canRedo={false}
        onTool={vi.fn()}
        onInk={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onFinish={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Finish drawing" }).className,
    ).toContain("whitespace-nowrap");
  });
});
