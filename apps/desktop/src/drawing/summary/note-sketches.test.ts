import { describe, expect, it, vi } from "vitest";

import { sketch } from "../describe/bench/sketch-builder";
import {
  loadNoteSketches,
  sketchMarker,
  sketchesToCleanUp,
} from "./note-sketches";

const SCENE = sketch(680, 300)
  .box("r1", ["Postes testeurs"], 30, 60)
  .box("r2", ["Serveur interne"], 340, 60)
  .arrow("r1", "r2", "audio")
  .done();

describe("loadNoteSketches", () => {
  it("describes each drawing by its reference index", async () => {
    const read = vi.fn().mockResolvedValue(SCENE);
    const sketches = await loadNoteSketches(
      [
        { attachmentId: "photo.png" },
        { attachmentId: "dessin-1.png", drawingSceneId: "dessin-1.scene.json" },
      ],
      read,
    );

    expect([...sketches.keys()]).toEqual([1]);
    const found = sketches.get(1)!;
    expect(found.attachmentId).toBe("dessin-1.png");
    expect(found.lines.join("\n")).toContain("« Postes testeurs »");
    expect(found.strokes).toBe(0);
    expect(read).toHaveBeenCalledWith("dessin-1.scene.json");
  });

  it("reads a scene cited twice only once", async () => {
    const read = vi.fn().mockResolvedValue(SCENE);
    const ref = { attachmentId: "d.png", drawingSceneId: "d.scene.json" };
    const sketches = await loadNoteSketches([ref, ref], read);

    expect(read).toHaveBeenCalledTimes(1);
    expect(sketches.size).toBe(2);
    expect(sketchesToCleanUp(sketches)).toHaveLength(1);
  });

  it("leaves an unreadable scene as a plain image", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("disque"));
    const sketches = await loadNoteSketches(
      [
        { attachmentId: "a.png", drawingSceneId: "a.scene.json" },
        { attachmentId: "b.png", drawingSceneId: "b.scene.json" },
      ],
      read,
    );

    expect(sketches.size).toBe(0);
  });
});

describe("sketchMarker", () => {
  it("appends the sketch description after the marker", async () => {
    const sketches = await loadNoteSketches(
      [{ attachmentId: "d.png", drawingSceneId: "d.scene.json" }],
      async () => SCENE,
    );

    const text = sketchMarker("[Image 1]", sketches.get(0));
    expect(text).toMatch(
      /^\[Image 1\] \(croquis de l'utilisateur ; éléments dessinés :\n- /,
    );
    expect(text).toContain("« Serveur interne »");
    expect(sketchMarker("[Image 2]", undefined)).toBe("[Image 2]");
  });
});
