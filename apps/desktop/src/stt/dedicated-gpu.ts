import { useQuery } from "@tanstack/react-query";

import { loadLocalHardware } from "./local-hardware";

// Carte graphique dédiée (0.9.0, synthèse sans serveur) : avec 8 Gio de
// mémoire vidéo ou plus, le poste peut faire tourner son propre modèle de
// synthèse. Lu par la commande du matériel, sans le micro-banc de la sonde.

export const DEDICATED_GPU_MIN_VRAM_BYTES = 8 * 1024 ** 3;

type Pick = {
  vramBytes: number | null;
  name: string | null;
  sufficient: boolean;
};

const NONE: Pick = { vramBytes: null, name: null, sufficient: false };

/** La carte qui a le plus de mémoire dédiée connue ; mémoire inconnue → pas suffisante. */
export function pickDedicatedGpu(
  gpus: readonly { name: string; vramBytes: number | null }[],
): Pick {
  let best: { name: string; vramBytes: number | null } | null = null;
  for (const gpu of gpus) {
    if (
      !best ||
      (gpu.vramBytes !== null &&
        (best.vramBytes === null || gpu.vramBytes > best.vramBytes))
    ) {
      best = gpu;
    }
  }
  if (!best) return NONE;
  return {
    name: best.name,
    vramBytes: best.vramBytes,
    sufficient:
      best.vramBytes !== null && best.vramBytes >= DEDICATED_GPU_MIN_VRAM_BYTES,
  };
}

export function useDedicatedGpu(): Pick & { isLoading: boolean } {
  const query = useQuery({
    queryKey: ["dedicated-gpu"],
    queryFn: async () => pickDedicatedGpu((await loadLocalHardware()).gpus),
    staleTime: Infinity,
    retry: false,
  });
  return { ...(query.data ?? NONE), isLoading: query.isLoading };
}

/** « 12 Go » / « 12 GB » : mémoire vidéo arrondie au Gio entier. */
export function formatVram(bytes: number, locale: string): string {
  const french = locale.toLowerCase().startsWith("fr");
  return `${Math.round(bytes / 1024 ** 3)} ${french ? "Go" : "GB"}`;
}
