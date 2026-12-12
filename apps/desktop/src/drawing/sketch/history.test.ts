import { describe, expect, it } from "vitest";

import { createHistory } from "./history";

describe("createHistory", () => {
  it("annule et rétablit dans l'ordre", () => {
    const h = createHistory<number[]>([]);
    h.push([1]);
    h.push([1, 2]);
    expect(h.undo()).toEqual([1]);
    expect(h.undo()).toEqual([]);
    expect(h.undo()).toEqual([]);
    expect(h.redo()).toEqual([1]);
    expect(h.redo()).toEqual([1, 2]);
    expect(h.redo()).toEqual([1, 2]);
  });

  it("oublie les états rétablissables après un nouveau geste", () => {
    const h = createHistory<string>("a");
    h.push("b");
    h.undo();
    h.push("c");
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBe("a");
  });

  it("garde au plus `limit` états passés", () => {
    const h = createHistory(0, 3);
    for (let i = 1; i <= 10; i++) h.push(i);
    h.undo();
    h.undo();
    h.undo();
    expect(h.canUndo()).toBe(false);
    expect(h.current()).toBe(7);
  });
});
