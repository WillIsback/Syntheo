import { describe, expect, it } from "vitest";

import { growthOf, MAX_GROWTH } from "./test-growth";

describe("mesure de croissance", () => {
  // Témoin : la mesure reste capable de voir un temps quadratique.
  it("détecte toujours un temps quadratique", () => {
    // Relit la suite depuis chaque caractère, comme l'ancienne règle des
    // puces.
    const quadratic = (text: string) => {
      let total = 0;
      for (let start = 0; start < text.length; start++) {
        for (let index = start; index < text.length; index++) {
          if (text.charCodeAt(index) === 122) total++;
        }
      }
      return total;
    };
    const small = "a".repeat(1_000);
    const large = "a".repeat(8_000);
    expect(
      growthOf(
        () => quadratic(small),
        () => quadratic(large),
      ),
    ).toBeGreaterThan(MAX_GROWTH);
  });
});
