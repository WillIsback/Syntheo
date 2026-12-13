import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSettledSrc } from "./settled-src";

// Retour de William (alpha 0.10.0-4) : quand le schéma mis au propre
// remplace le croquis, l'image ne doit pas se vider le temps du chargement.
// L'ancienne reste affichée jusqu'à ce que la nouvelle soit décodée.
const pending: { src: string; resolve: () => void; reject: () => void }[] = [];

beforeEach(() => {
  pending.length = 0;
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode() {
        return new Promise<void>((resolve, reject) => {
          pending.push({ src: this.src, resolve, reject });
        });
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("image remplacée sans trou", () => {
  it("affiche tout de suite la première image", () => {
    const { result } = renderHook(() => useSettledSrc("a.png"));
    expect(result.current).toBe("a.png");
  });

  it("garde l'ancienne image jusqu'au décodage de la nouvelle", async () => {
    const { result, rerender } = renderHook(({ src }) => useSettledSrc(src), {
      initialProps: { src: "croquis.png" as string | undefined },
    });
    rerender({ src: "schema.png" });
    expect(result.current).toBe("croquis.png");
    expect(pending.map((p) => p.src)).toEqual(["schema.png"]);
    await act(async () => pending[0]!.resolve());
    expect(result.current).toBe("schema.png");
  });

  it("passe quand même à la nouvelle image si le décodage échoue", async () => {
    const { result, rerender } = renderHook(({ src }) => useSettledSrc(src), {
      initialProps: { src: "a.png" as string | undefined },
    });
    rerender({ src: "b.png" });
    await act(async () => pending[0]!.reject());
    expect(result.current).toBe("b.png");
  });

  it("ignore une image dépassée par une plus récente", async () => {
    const { result, rerender } = renderHook(({ src }) => useSettledSrc(src), {
      initialProps: { src: "a.png" as string | undefined },
    });
    rerender({ src: "b.png" });
    rerender({ src: "c.png" });
    await act(async () => pending[1]!.resolve());
    await act(async () => pending[0]!.resolve());
    expect(result.current).toBe("c.png");
  });
});
