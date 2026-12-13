import { describe, expect, it } from "vitest";

import { parseSketchScene } from "../../sketch/scene";
import { describeSketchForModel } from "../sketch-text";
import { BENCH_CASES } from "./cases";

describe("croquis fictifs du banc", () => {
  it("compte treize croquis aux identifiants uniques", () => {
    expect(BENCH_CASES).toHaveLength(13);
    expect(new Set(BENCH_CASES.map((c) => c.id)).size).toBe(13);
  });

  it.each(BENCH_CASES)(
    "$id : scène valide et décrite",
    ({ scene, expect: e }) => {
      expect(parseSketchScene(scene).success).toBe(true);
      const text = describeSketchForModel(scene).lines.join("\n").toLowerCase();
      for (const word of e.drawn) expect(text).toContain(word.toLowerCase());
    },
  );
});
