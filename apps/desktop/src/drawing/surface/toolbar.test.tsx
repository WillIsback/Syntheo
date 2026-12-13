import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("met l'outil Sélection en premier (touche V)", () => {
    const onTool = vi.fn();
    render(
      <DrawingToolbar
        tool="pen"
        ink="green"
        mode="light"
        canUndo={false}
        canRedo={false}
        onTool={onTool}
        onInk={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onFinish={vi.fn()}
      />,
    );
    const first = screen.getAllByRole("button")[0]!;
    expect(first.getAttribute("aria-label")).toBe("Select (V)");
    fireEvent.click(first);
    expect(onTool).toHaveBeenCalledWith("select");
  });
});

// Issue 990 : choix des pointes, visible avec l'outil Flèche ou une flèche
// sélectionnée.
describe("pointes de flèche dans la barre", () => {
  const renderBar = (props: {
    tool: "pen" | "arrow" | "select";
    arrowHeads?: "none" | "end" | "both";
    showArrowHeads?: boolean;
    onArrowHeads?: (heads: "none" | "end" | "both") => void;
  }) =>
    render(
      <DrawingToolbar
        ink="green"
        mode="light"
        canUndo={false}
        canRedo={false}
        onTool={vi.fn()}
        onInk={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onFinish={vi.fn()}
        arrowHeads={props.arrowHeads ?? "end"}
        onArrowHeads={props.onArrowHeads ?? vi.fn()}
        {...props}
      />,
    );

  it("propose aucune, une ou deux pointes avec l'outil Flèche", () => {
    const onArrowHeads = vi.fn();
    renderBar({ tool: "arrow", arrowHeads: "end", onArrowHeads });
    const group = screen.getByRole("group", { name: "Arrowheads" });
    expect(group).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "One arrowhead" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: "No arrowhead (line)" }),
    );
    expect(onArrowHeads).toHaveBeenCalledWith("none");
    fireEvent.click(screen.getByRole("button", { name: "Two arrowheads" }));
    expect(onArrowHeads).toHaveBeenCalledWith("both");
  });

  it("le cache avec un autre outil, sauf flèche sélectionnée", () => {
    renderBar({ tool: "pen" });
    expect(screen.queryByRole("group", { name: "Arrowheads" })).toBeNull();
    cleanup();
    renderBar({ tool: "select", showArrowHeads: true });
    expect(screen.getByRole("group", { name: "Arrowheads" })).toBeTruthy();
  });
});
