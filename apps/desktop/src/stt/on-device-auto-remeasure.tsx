import { useEffect } from "react";

import { commands as transcriptionCommands } from "@syntheo/plugin-transcription";

import { loadLocalHardware, onBatteryOf } from "./local-hardware";
import { useOnDeviceCommissioning, useOnDeviceStatus } from "./on-device";
import { remeasureOnDevice, useOnDeviceInstall } from "./on-device-install";
import { installEntryOf, shouldAutoRemeasure } from "./on-device-install-logic";

import { useConfigValues } from "~/shared/config";

// Nouvelle mesure d'office après une mise à jour (0.9.0, spec 5.7) : quand
// « Sur ce poste » est allumé, installé mais pas encore mesuré pour cette
// version, le poste est réglé à nouveau, une seule fois par lancement, sur
// secteur (ou poste fixe) et hors écoute. Rien de lourd d'autre : ni
// vérification du poste, ni téléchargement. Sinon, la carte et l'accueil
// proposent « Régler maintenant ».

let alreadyTried = false;
let reading = false;

export function resetAutoRemeasureForTests(): void {
  alreadyTried = false;
  reading = false;
}

async function capturing(): Promise<boolean> {
  const result = await transcriptionCommands.getCaptureState();
  return result.status !== "ok" || result.data !== "inactive";
}

export function OnDeviceAutoRemeasure(): null {
  const status = useOnDeviceStatus();
  const installed =
    !!status.data?.companion && status.data.models.kind === "installed";
  const commissioning = useOnDeviceCommissioning(installed);
  const { stt_on_device } = useConfigValues(["stt_on_device"] as const);
  const { phase } = useOnDeviceInstall();
  const entry =
    status.data && (!installed || commissioning.isSuccess)
      ? installEntryOf({
          status: status.data,
          commissioning: commissioning.data,
          onDeviceChosen: !!stt_on_device,
        })
      : null;

  useEffect(() => {
    if (entry !== "remeasure" || phase !== "idle" || alreadyTried || reading) {
      return;
    }
    reading = true;
    void (async () => {
      try {
        // Lus seulement quand une nouvelle mesure est attendue.
        const [hardware, recording] = await Promise.all([
          loadLocalHardware().catch(() => null),
          capturing(),
        ]);
        const go = shouldAutoRemeasure({
          entry,
          phase,
          capturing: recording,
          onBattery: onBatteryOf(hardware),
          alreadyTried,
        });
        if (go) {
          alreadyTried = true;
          await remeasureOnDevice();
        }
      } finally {
        reading = false;
      }
    })();
  }, [entry, phase]);

  return null;
}
