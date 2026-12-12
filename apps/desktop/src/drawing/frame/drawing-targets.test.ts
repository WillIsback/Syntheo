import { describe, expect, it, vi } from "vitest";

import {
  drawingTargetFor,
  registerDrawingTarget,
  unregisterDrawingTarget,
} from "./drawing-targets";

describe("éditeurs où l'on peut dessiner", () => {
  it("garde le dernier éditeur inscrit pour une session", () => {
    const a = { id: "a" } as never;
    const b = { id: "b" } as never;
    registerDrawingTarget("s1", a);
    registerDrawingTarget("s1", b);
    expect(drawingTargetFor("s1")).toBe(b);
    unregisterDrawingTarget("s1", b);
    expect(drawingTargetFor("s1")).toBe(a);
    unregisterDrawingTarget("s1", a);
    expect(drawingTargetFor("s1")).toBeNull();
  });

  it("ignore le retrait d'un éditeur inconnu", () => {
    const a = { id: "a" } as never;
    registerDrawingTarget("s2", a);
    unregisterDrawingTarget("s2", { id: "x" } as never);
    expect(drawingTargetFor("s2")).toBe(a);
    void vi;
  });
});
