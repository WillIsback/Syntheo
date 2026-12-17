// Schéma dessiné en direct dans la synthèse (spec § 3.2) : la scène du
// schéma est redessinée aux couleurs du thème et de la palette courants, dans
// le style de sa mise en page (celui de son PNG). Le PNG clair reste dessous
// en repli : tant que la scène n'est pas lue, ou si elle est illisible, rien
// n'est posé.
import { useEffect, useRef, useState } from "react";

import { diagramColors } from "../diagram/colors";
import { drawScene } from "../diagram/draw-scene";
import { useColorMode } from "../surface/use-color-mode";
import { type DiagramFile, loadDiagramFonts } from "./diagram-file";
import { diagramLabels } from "./labels";

import { useConfigValue } from "~/shared/config";
import { normalizePalette } from "~/shared/theme/palette";

type LoadDiagram = (sceneId: string) => Promise<DiagramFile | null>;

const CACHE_SIZE = 32;

export function createLiveDiagram(load: LoadDiagram) {
  // Un fichier de schéma ne change jamais sous son identifiant : changer de
  // style ou de type en écrit un nouveau.
  const cache = new Map<string, DiagramFile>();

  function remember(sceneId: string, file: DiagramFile) {
    cache.set(sceneId, file);
    if (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }

  return function LiveDiagram({
    sceneId,
    onReady,
  }: {
    sceneId: string;
    onReady?: (ready: boolean) => void;
  }) {
    const [file, setFile] = useState<DiagramFile | null>(
      () => cache.get(sceneId) ?? null,
    );
    const mode = useColorMode();
    const palette = normalizePalette(useConfigValue("palette"));
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [width, setWidth] = useState(0);
    const [fontsReady, setFontsReady] = useState(false);

    useEffect(() => {
      let alive = true;
      void loadDiagramFonts().then(() => alive && setFontsReady(true));
      return () => {
        alive = false;
      };
    }, []);

    useEffect(() => {
      if (cache.has(sceneId)) return;
      let alive = true;
      load(sceneId)
        .then((loaded) => {
          if (!loaded) return;
          remember(sceneId, loaded);
          if (alive) setFile(loaded);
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
    }, [file]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || !file || !fontsReady) return;
      const { scene, look } = file;
      const shown = width > 0 ? width : scene.width;
      const ratio = window.devicePixelRatio || 1;
      const scale = (shown / scene.width) * ratio;
      canvas.width = Math.round(scene.width * scale);
      canvas.height = Math.round(scene.height * scale);
      // QA 0.10.0-19 (D1) : pixel pour pixel. La hauteur affichée suit la
      // hauteur arrondie du canvas, pas celle de l'image dessous (une
      // fraction de pixel rééchantillonnait le dessin et perdait une rangée).
      canvas.style.height = `${canvas.height / ratio}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, scene.width, scene.height);
      drawScene(ctx, scene, {
        style: look.style,
        colors: diagramColors(palette, mode),
        labelFont: look.labelFont,
        labels: diagramLabels(scene.type),
      });
      onReady?.(true);
    }, [file, fontsReady, mode, palette, width, onReady]);

    // Retirée (« Garder le croquis seul », nœud supprimé) : le PNG revient.
    useEffect(() => () => onReady?.(false), [onReady]);

    if (!file) return null;
    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-diagram-live={mode}
        className="bg-card pointer-events-none absolute inset-0 h-full w-full rounded-md"
      />
    );
  };
}
