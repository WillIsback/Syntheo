// Croquis dessiné en direct dans la note (spec § 9.10, décision de William
// du 2026-12-12) : la scène du croquis est redessinée aux couleurs du thème,
// par-dessus le PNG enregistré, avec le moteur du tracé. Le PNG reste clair
// (export, PDF, modèle, note copiée sans scène) et sert de repli : tant que
// la scène n'est pas lue, ou si elle manque ou est illisible, rien n'est
// posé et le PNG reste visible.
import { useEffect, useRef, useState } from "react";

import { drawSketch } from "../sketch/render";
import type { SketchScene } from "../sketch/scene";
import { useColorMode } from "../surface/use-color-mode";

type LoadScene = (sceneId: string) => Promise<SketchScene | null>;

const CACHE_SIZE = 32;

export function createLiveSketch(load: LoadScene) {
  // Scènes déjà lues, par identifiant : une scène ne change jamais sous son
  // identifiant (la réédition en écrit une nouvelle).
  const cache = new Map<string, SketchScene>();

  function remember(sceneId: string, scene: SketchScene) {
    cache.set(sceneId, scene);
    if (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }

  return function LiveSketch({ sceneId }: { sceneId: string }) {
    const [scene, setScene] = useState<SketchScene | null>(
      () => cache.get(sceneId) ?? null,
    );
    const mode = useColorMode();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [width, setWidth] = useState(0);

    useEffect(() => {
      if (cache.has(sceneId)) return;
      let alive = true;
      load(sceneId)
        .then((loaded) => {
          if (!loaded) return;
          remember(sceneId, loaded);
          if (alive) setScene(loaded);
        })
        .catch(() => {
          // Repli silencieux sur le PNG clair.
        });
      return () => {
        alive = false;
      };
    }, [sceneId]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const observer = new ResizeObserver(() => setWidth(canvas.clientWidth));
      observer.observe(canvas);
      setWidth(canvas.clientWidth);
      return () => observer.disconnect();
    }, [scene]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || !scene) return;
      const shown = width > 0 ? width : scene.width;
      const ratio = window.devicePixelRatio || 1;
      const scale = (shown / scene.width) * ratio;
      canvas.width = Math.round(scene.width * scale);
      canvas.height = Math.round(scene.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, scene.width, scene.height);
      drawSketch(ctx, scene.elements, { mode });
    }, [scene, mode, width]);

    if (!scene) return null;
    // Deux pixels de plus de chaque côté : couvrent les coins anticrénelés et
    // le bord fractionnaire du PNG clair, dessous, qui pointeraient en blanc
    // sur le thème sombre (l'anneau de sélection reste visible au-delà).
    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-drawing-live={mode}
        className="bg-card pointer-events-none absolute -inset-[2px] h-[calc(100%+4px)] w-[calc(100%+4px)] rounded-[8px]"
      />
    );
  };
}
