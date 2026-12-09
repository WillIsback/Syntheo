import {
  type Hardware,
  commands as transcriptionCommands,
} from "@syntheo/plugin-transcription";

// Matériel du poste (batterie, carte graphique, mémoire), lu en quelques
// millisecondes, sans le micro-banc de la sonde : autorisé pendant une
// écoute.

export async function loadLocalHardware(): Promise<Hardware> {
  const result = await transcriptionCommands.readLocalHardware();
  if (result.status === "error") throw new Error(result.error);
  return result.data;
}

/** Sur batterie : true ; secteur : false ; poste fixe sans batterie : null. */
export function onBatteryOf(
  hardware: Hardware | null | undefined,
): boolean | null {
  return hardware?.onBattery ?? null;
}
