import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import {
  type Hardware,
  commands as transcriptionCommands,
} from "@syntheo/plugin-transcription";

// Matériel du poste (batterie, carte graphique, mémoire), lu en quelques
// millisecondes, sans le micro-banc de la sonde : autorisé pendant une
// écoute.

export const LOCAL_HARDWARE_QUERY_KEY = ["local-hardware"] as const;

export async function loadLocalHardware(): Promise<Hardware> {
  const result = await transcriptionCommands.readLocalHardware();
  if (result.status === "error") throw new Error(result.error);
  return result.data;
}

export function useLocalHardware(): UseQueryResult<Hardware> {
  return useQuery({
    queryKey: LOCAL_HARDWARE_QUERY_KEY,
    queryFn: loadLocalHardware,
    staleTime: 60_000,
  });
}

/** Sur batterie : true ; secteur : false ; poste fixe sans batterie : null. */
export function onBatteryOf(
  hardware: Hardware | null | undefined,
): boolean | null {
  return hardware?.onBattery ?? null;
}
