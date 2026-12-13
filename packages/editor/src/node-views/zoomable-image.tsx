// Image vue sur place dans la note, zoomable (issue 973 : croquis d'origine
// à la place du schéma). Ctrl + molette zoome autour du pointeur, double clic
// passe à ×2 puis revient ; zoomée, elle se déplace à la main. La molette
// seule n'est pas prise : elle fait défiler la note.
import { useEffect, useRef, useState } from "react";

import { cn } from "@syntheo/utils";

const MAX_SCALE = 4;

type View = { scale: number; x: number; y: number };
const IDENTITY: View = { scale: 1, x: 0, y: 0 };

/** Zoom vers `scale` en gardant fixe le point `p` (repère du cadre). */
function zoomAt(view: View, scale: number, p: { x: number; y: number }) {
  const next = Math.min(MAX_SCALE, Math.max(1, scale));
  if (next === 1) return IDENTITY;
  const k = next / view.scale;
  return {
    scale: next,
    x: p.x - (p.x - view.x) * k,
    y: p.y - (p.y - view.y) * k,
  };
}

export function ZoomableImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(IDENTITY);
  const [shown, setShown] = useState(false);
  const dragRef = useRef<{ x: number; y: number; view: View } | null>(null);

  // Fondu à l'apparition.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // La molette est écoutée en direct (non passive) pour retenir Ctrl +
  // molette, et elle seule.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = frame.getBoundingClientRect();
      const p = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setView((v) => zoomAt(v, v.scale * Math.exp(-event.deltaY / 300), p));
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, []);

  const point = (event: { clientX: number; clientY: number }) => {
    const rect = frameRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  return (
    <div
      ref={frameRef}
      data-testid="zoomable-image"
      className={cn([
        "relative w-full overflow-hidden rounded-md transition-opacity duration-150",
        shown ? "opacity-100" : "opacity-0",
        view.scale > 1 ? "cursor-grab" : "cursor-zoom-in",
        className,
      ])}
      onDoubleClick={(event) => {
        event.stopPropagation();
        const p = point(event);
        setView((v) => (v.scale > 1 ? IDENTITY : zoomAt(v, 2, p)));
      }}
      onPointerDown={(event) => {
        if (view.scale <= 1 || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragRef.current = { x: event.clientX, y: event.clientY, view };
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag) return;
        setView({
          ...drag.view,
          x: drag.view.x + event.clientX - drag.x,
          y: drag.view.y + event.clientY - drag.y,
        });
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        className="bg-card block w-full origin-top-left rounded-md select-none"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
        }}
      />
    </div>
  );
}
