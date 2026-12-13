import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import type { EditorView } from "prosemirror-view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useDrawFromSummary } from "./draw-from-summary";
import { onDrawingInNotesRequest } from "./notes-drawing-request";

// Retour de l'alpha 0.10.0-1 : depuis la synthèse, « / Dessin » et Ctrl Maj D
// demandent un dessin dans « Mes notes ».

const offs: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const off of offs) off();
  offs.length = 0;
});

describe("useDrawFromSummary", () => {
  it("propose « Dessin » dans le menu « / » de la synthèse", () => {
    const request = vi.fn();
    offs.push(onDrawingInNotesRequest("s1", request));
    const { result } = renderHook(() => useDrawFromSummary("s1", true));

    const entry = result.current.find((command) => command.id === "drawing");
    expect(entry?.keywords).toContain("dessin");
    entry!.run({} as EditorView);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("répond à Ctrl Maj D, et à rien en aperçu", () => {
    const request = vi.fn();
    offs.push(onDrawingInNotesRequest("s1", request));
    const { unmount } = renderHook(() => useDrawFromSummary("s1", true));

    fireEvent.keyDown(document, {
      key: "d",
      code: "KeyD",
      ctrlKey: true,
      shiftKey: true,
    });
    fireEvent.keyUp(document, {
      key: "d",
      code: "KeyD",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(request).toHaveBeenCalledTimes(1);
    unmount();
    fireEvent.keyDown(document, {
      key: "d",
      code: "KeyD",
      ctrlKey: true,
      shiftKey: true,
    });
    fireEvent.keyUp(document, {
      key: "d",
      code: "KeyD",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(request).toHaveBeenCalledTimes(1);

    renderHook(() => useDrawFromSummary("s1", false));
    fireEvent.keyDown(document, {
      key: "d",
      code: "KeyD",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
