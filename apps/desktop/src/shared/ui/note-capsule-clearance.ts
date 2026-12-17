import { useEffect, useState } from "react";

const CAPSULE_SELECTOR = "[data-note-capsule]";
/** Écart entre le haut de la capsule et le premier toast. */
const CAPSULE_TOAST_GAP_PX = 8;

/**
 * Distance au bas de la fenêtre au-dessus de laquelle placer les toasts pour
 * ne pas recouvrir la capsule d'écoute (issue 909), ou `null` sans capsule
 * affichée. Suit l'apparition, le retrait et le redimensionnement.
 */
export function measureNoteCapsuleClearance(): number | null {
  let clearance: number | null = null;
  for (const capsule of document.querySelectorAll(CAPSULE_SELECTOR)) {
    const rect = capsule.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const fromBottom = window.innerHeight - rect.top + CAPSULE_TOAST_GAP_PX;
    clearance = Math.max(clearance ?? 0, Math.round(fromBottom));
  }
  return clearance;
}

export function useNoteCapsuleClearance(): number | null {
  const [clearance, setClearance] = useState<number | null>(null);

  useEffect(() => {
    let frame: number | null = null;
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => schedule());
    const observed = new Set<Element>();

    function measure() {
      frame = null;
      for (const capsule of document.querySelectorAll(CAPSULE_SELECTOR)) {
        if (!observed.has(capsule)) {
          observed.add(capsule);
          resizeObserver?.observe(capsule);
        }
      }
      for (const capsule of observed) {
        if (!capsule.isConnected) {
          observed.delete(capsule);
          resizeObserver?.unobserve(capsule);
        }
      }
      const next = measureNoteCapsuleClearance();
      setClearance((previous) => (previous === next ? previous : next));
    }
    function schedule() {
      if (frame === null) frame = requestAnimationFrame(measure);
    }

    // La capsule apparaît et disparaît avec la note ouverte et l'écoute.
    const mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    measure();

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return clearance;
}
