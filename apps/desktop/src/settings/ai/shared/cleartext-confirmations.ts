import { t } from "@lingui/core/macro";

import { isCleartextRemoteUrl } from "@syntheo/provider-validation";
import { toast } from "@syntheo/ui/components/ui/toast";

import { liveQueryClient } from "~/db";
import { normalizeStoredLlmSelection } from "~/settings/ai/llm/selection";
import {
  type AppSettingRow,
  parseAiProviders,
} from "~/settings/providers-storage";
import {
  getStoredSettingValues,
  parseSettingRows,
  SETTING_ROWS_SQL,
  setSettingValues,
} from "~/settings/queries";
import type { SettingValues } from "~/settings/schema";
import { useTabs } from "~/store/zustand/tabs";
import { normalizeStoredSttSelection } from "~/stt/model-selection";
import { loadOnDeviceStatus } from "~/stt/on-device";

// HTTP clair hors de ce poste (issues 646 et 665) : chaque adresse est
// confirmée une seule fois. Une adresse enregistrée par une version
// antérieure, jamais confirmée, est signalée au premier lancement après la
// mise à jour ; la confirmation est gardée dans `cleartext_http_confirmed`.
// Issue 823 : seule compte l'adresse du serveur qui sert (fournisseur
// sélectionné, transcription hors « Sur ce poste »), pas une adresse restée
// enregistrée pour un autre fournisseur.

/** Clé de comparaison d'une adresse : espaces retirés. */
export function cleartextKey(url: string): string {
  return url.trim();
}

export function parseConfirmedCleartextUrls(
  value: string | undefined,
): Set<string> {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

export async function loadConfirmedCleartextUrls(): Promise<Set<string>> {
  const { values } = await getStoredSettingValues();
  return parseConfirmedCleartextUrls(values.cleartext_http_confirmed);
}

/** Garde la confirmation d'une adresse HTTP clair. */
export async function confirmCleartextUrl(url: string): Promise<void> {
  const confirmed = await loadConfirmedCleartextUrls();
  const key = cleartextKey(url);
  if (confirmed.has(key)) return;
  confirmed.add(key);
  await setSettingValues({
    cleartext_http_confirmed: JSON.stringify([...confirmed].sort()),
  });
}

export type CleartextServerKind = "stt" | "llm";

/** Adresse d'un serveur qui sert, avec son type (transcription ou modèle de
 * langue). */
export type ActiveServerUrl = { kind: CleartextServerKind; url: string };

/**
 * Adresses des serveurs qui servent, lues comme le fait la connexion
 * (useSTTConnection, useLLMConnection) : celle du fournisseur sélectionné
 * (`current_stt_provider`, `current_llm_provider`), ligne récente d'abord,
 * sinon l'ancien document de réglages. Une adresse d'un autre fournisseur ne
 * compte pas, ni un fournisseur que la connexion refuse (retiré ou
 * inconnu, voir les normalisations du lancement). Transcription : aucune
 * tant que « Sur ce poste » est choisi (`stt_on_device`), sauf si
 * l'organisation l'interdit (`onDeviceAllowed` à faux) : l'écoute part alors
 * au serveur, comme dans resolveOnDeviceConnection.
 */
export function activeServerUrls(
  providerRows: AppSettingRow[],
  values: SettingValues,
  onDeviceAllowed?: boolean,
): ActiveServerUrl[] {
  const active: ActiveServerUrl[] = [];
  const onDevice = !!values.stt_on_device && onDeviceAllowed !== false;
  const selections: [CleartextServerKind, string | undefined][] = [
    [
      "stt",
      onDevice
        ? undefined
        : normalizeStoredSttSelection(values.current_stt_provider, undefined)
            .provider,
    ],
    [
      "llm",
      normalizeStoredLlmSelection(values.current_llm_provider, undefined)
        .provider,
    ],
  ];
  for (const [kind, providerId] of selections) {
    if (!providerId) continue;
    const provider = parseAiProviders(providerRows, kind)[
      `${kind}:${providerId}`
    ];
    const url = cleartextKey(String(provider?.base_url ?? ""));
    if (url) active.push({ kind, url });
  }
  return active;
}

/** Serveurs qui servent (voir `activeServerUrls`) dont l'adresse est en HTTP
 * clair hors de ce poste et n'a jamais été confirmée. */
export function unconfirmedCleartextUrls(
  providerRows: AppSettingRow[],
  values: SettingValues,
  confirmed: Set<string>,
  onDeviceAllowed?: boolean,
): ActiveServerUrl[] {
  return activeServerUrls(providerRows, values, onDeviceAllowed).filter(
    ({ url }) => isCleartextRemoteUrl(url) && !confirmed.has(url),
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function cleartextToastId({ kind, url }: ActiveServerUrl): string {
  return `cleartext-legacy:${kind}:${url}`;
}

function cleartextServerMessage({ kind, url }: ActiveServerUrl): string {
  const host = hostOf(url);
  return kind === "stt"
    ? t`Unencrypted connection to the transcription server ${host}: the audio and the API key travel in clear text on the network. Keep this address, or switch the server to HTTPS.`
    : t`Unencrypted connection to the language model server ${host}: your notes and the API key travel in clear text on the network. Keep this address, or switch the server to HTTPS.`;
}

function showCleartextPrompt(server: ActiveServerUrl): void {
  toast.warning(cleartextServerMessage(server), {
    id: cleartextToastId(server),
    duration: Infinity,
    action: {
      label: t`Keep unencrypted HTTP`,
      onClick: () => {
        void confirmCleartextUrl(server.url).catch((error) =>
          console.error("[server] failed to save the confirmation", error),
        );
      },
    },
    secondaryAction: {
      label: t`Open settings`,
      onClick: () =>
        useTabs.getState().openNew({
          type: "settings",
          state: {
            tab: server.kind === "stt" ? "transcription" : "intelligence",
          },
        }),
    },
  });
}

type SettingRowWithSource = AppSettingRow & { source_rank?: number };

/**
 * Suit les serveurs qui servent pendant toute la vie de la fenêtre
 * principale. Une demande de confirmation par adresse HTTP clair hors de ce
 * poste, au lancement, puis chaque fois qu'une telle adresse devient celle
 * qui sert (changement de fournisseur, « Sur ce poste » décoché). Une
 * demande dont l'adresse ne sert plus, ou vient d'être confirmée, est
 * retirée. Fermer une demande sans choisir la fait revenir au prochain
 * lancement, ou quand l'adresse redevient celle qui sert.
 */
export function createCleartextPromptTracker(onDeviceAllowed?: boolean) {
  let shown = new Map<string, ActiveServerUrl>();
  return (rows: SettingRowWithSource[]) => {
    // Adresses des fournisseurs : `app_settings` seul, comme
    // useAiProvidersState ; réglages : les deux tables, comme
    // getStoredSettingValues.
    const providerRows = rows.filter((row) => !row.source_rank);
    const { values } = parseSettingRows(rows);
    const pending = unconfirmedCleartextUrls(
      providerRows,
      values,
      parseConfirmedCleartextUrls(values.cleartext_http_confirmed),
      onDeviceAllowed,
    );
    const next = new Map(
      pending.map((server) => [cleartextToastId(server), server]),
    );
    for (const id of shown.keys()) {
      if (!next.has(id)) toast.dismiss(id);
    }
    for (const [id, server] of next) {
      if (!shown.has(id)) showCleartextPrompt(server);
    }
    shown = next;
  };
}

/** Au démarrage de la fenêtre principale : voir createCleartextPromptTracker. */
export async function watchCleartextServerUrls(): Promise<void> {
  // Politique « Sur ce poste » lue une fois : illisible, elle reste inconnue
  // et le choix enregistré fait foi.
  const onDeviceAllowed = await loadOnDeviceStatus().then(
    (status) => status.allowed,
    () => undefined,
  );
  const track = createCleartextPromptTracker(onDeviceAllowed);
  track(await liveQueryClient.execute<SettingRowWithSource>(SETTING_ROWS_SQL));
  await liveQueryClient.subscribe<SettingRowWithSource>(SETTING_ROWS_SQL, [], {
    onData: track,
    onError: (error) =>
      console.error("[server] failed to follow the server addresses", error),
  });
}
