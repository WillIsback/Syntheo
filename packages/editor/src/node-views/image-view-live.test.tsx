import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Croquis dessiné en direct (spec Dessin § 9.10) : l'image d'un dessin reçoit
// la couche vivante fournie par l'application, posée sur le PNG qui reste
// dessous en repli. Sans scène ni couche vivante, le PNG seul.
vi.mock("@handlewithcare/react-prosemirror", () => ({
  useEditorEventCallback: (callback: unknown) => callback,
  useIsNodeSelected: () => false,
  useStopEvent: () => {},
}));

import { DrawingEditorContext, type DrawingEditing } from "./drawing-editor";
import { ResizableImageView } from "./image-view";

let ready: ((value: boolean) => void) | undefined;

function Live({
  sceneId,
  onReady,
}: {
  sceneId: string;
  onReady: (value: boolean) => void;
}) {
  ready = onReady;
  return <canvas data-testid="live" data-scene={sceneId} />;
}

function view(attrs: Record<string, unknown>, editing: DrawingEditing | null) {
  const nodeProps = {
    node: {
      attrs: { editorWidth: 80, src: "asset://localhost/d.png", ...attrs },
    },
    getPos: () => 0,
  } as never;
  return (
    <DrawingEditorContext.Provider value={editing}>
      <ResizableImageView nodeProps={nodeProps} />
    </DrawingEditorContext.Provider>
  );
}

const editing: DrawingEditing = { edit: () => {}, caption: "Dessin", Live };

describe("ResizableImageView, croquis vivant", () => {
  afterEach(cleanup);

  it("pose la couche vivante sur le PNG d'un dessin", () => {
    render(view({ drawingSceneId: "scene-1" }, editing));
    expect(screen.getByTestId("live").dataset.scene).toBe("scene-1");
    expect(document.querySelector("img")?.getAttribute("src")).toBe(
      "asset://localhost/d.png",
    );
  });

  it("cache le PNG une fois la couche dessinée, et le rend si elle se retire", () => {
    render(view({ drawingSceneId: "scene-1" }, editing));
    const img = document.querySelector("img")!;
    expect(img.classList.contains("invisible")).toBe(false);
    act(() => ready?.(true));
    expect(img.classList.contains("invisible")).toBe(true);
    act(() => ready?.(false));
    expect(img.classList.contains("invisible")).toBe(false);
  });

  it("n'en pose pas sur une image ordinaire", () => {
    render(view({}, editing));
    expect(screen.queryByTestId("live")).toBeNull();
  });

  it("garde le PNG seul sans couche vivante fournie", () => {
    render(
      view(
        { drawingSceneId: "scene-1" },
        { edit: () => {}, caption: "Dessin" },
      ),
    );
    expect(screen.queryByTestId("live")).toBeNull();
    expect(document.querySelector("img")).not.toBeNull();
  });
});
