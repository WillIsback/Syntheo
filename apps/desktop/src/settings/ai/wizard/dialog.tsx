import { Trans, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@syntheo/ui/components/ui/dialog";

import { checkWizardAddress } from "./address";
import { AddressStep } from "./address-step";
import { CheckStep } from "./check-step";
import { KeyStep } from "./key-step";
import type { WizardKind, WizardStart } from "./open";
import {
  applyWizardWrites,
  planWizardWrites,
  type WizardResult,
} from "./writes";

import { resolveServerProviderId } from "~/settings/ai/shared/server-connection";
import { useManagedSettingIds } from "~/settings/managed";
import { useAiProvidersState } from "~/settings/providers";
import { useSettingsReady } from "~/settings/queries";
import { requestSettingFocus } from "~/settings/setting-focus";
import { useConfigValue } from "~/shared/config";

// Assistant de configuration d'un serveur (0.9.0) : adresse, clé, puis
// vérification. Rien n'est écrit avant « Terminer » : fermer, Échap ou un clic
// hors du dialogue annule sans rien écrire, l'ancien serveur reste actif.

/** Serveur enregistré au moment d'ouvrir l'assistant. */
type StoredServer = { providerId: string; url: string; apiKey: string };

type WizardDraft = {
  step: 0 | 1 | 2;
  url: string;
  key: string;
  noKey: boolean;
  cleartextAccepted: boolean;
};

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-3 py-1.5 text-[13px] disabled:opacity-60";
const PRIMARY =
  "bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-[13px] font-medium disabled:opacity-60";

export function ServerWizardDialog({
  kind,
  start = "address",
  onClose,
}: {
  kind: WizardKind;
  start?: WizardStart;
  onClose: () => void;
}) {
  // Le brouillon est prérempli une seule fois : il attend le serveur
  // enregistré (adresse, clé du coffre, fournisseur choisi), qui n'est pas
  // encore lu au premier rendu. Il est lu ici, par les lectures déjà prêtes :
  // celles d'un composant qui vient de se monter repartent vides à leur
  // premier rendu, et « Modifier » s'ouvrait sans l'adresse (issue 899).
  const providers = useAiProvidersState(kind);
  const settingsReady = useSettingsReady();
  const sttProvider = useConfigValue("current_stt_provider");
  if (!providers.isReady || !settingsReady) return null;
  const providerId = resolveServerProviderId(
    kind,
    sttProvider ?? undefined,
    providers.providers,
  );
  const saved = providers.providers[`${kind}:${providerId}`];
  return (
    <WizardBody
      kind={kind}
      start={start}
      onClose={onClose}
      stored={{
        providerId,
        url: String(saved?.base_url ?? "").trim(),
        apiKey: String(saved?.api_key ?? "").trim(),
      }}
    />
  );
}

/** Même machine (protocole, hôte, port) : seule une adresse vers la même machine garde la clé enregistrée. */
function sameServer(a: string, b: string): boolean {
  try {
    return new URL(a.trim()).origin === new URL(b.trim()).origin;
  } catch {
    return false;
  }
}

function WizardBody({
  kind,
  start,
  onClose,
  stored,
}: {
  kind: WizardKind;
  start: WizardStart;
  onClose: () => void;
  stored: StoredServer;
}) {
  const { t } = useLingui();
  const managedIds = useManagedSettingIds();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const addressManaged = managedIds.has(
    `ai_provider:${kind}:${stored.providerId}`,
  );
  // La clé enregistrée n'est jamais réaffichée : le champ reste vide, et la
  // laisser vide la garde (issue 899).
  // « Saisir la clé » (issue 939) : le serveur enregistré en demande une,
  // l'assistant s'ouvre sur la clé, case « pas de clé » décochée. Sans
  // adresse enregistrée, il part de l'adresse.
  const atKey = start === "key" && !!stored.url;
  const [draft, setDraft] = useState<WizardDraft>(() => ({
    step: atKey ? 1 : 0,
    url: stored.url,
    key: "",
    noKey: !atKey && !!stored.url && !stored.apiKey,
    cleartextAccepted: false,
  }));
  const update = (patch: Partial<WizardDraft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const check = checkWizardAddress(draft.url);
  const addressReady = addressManaged
    ? !!draft.url.trim()
    : check.kind === "ok" ||
      (check.kind === "cleartext" && draft.cleartextAccepted);
  // Gardée seulement vers la même machine : elle a été donnée pour ce
  // serveur, elle ne part pas vers un autre (issue 897).
  const savedKeyFits = !!stored.apiKey && sameServer(draft.url, stored.url);
  const apiKey = draft.noKey
    ? ""
    : draft.key.trim() || (savedKeyFits ? stored.apiKey : "");
  const keyReady = draft.noKey || apiKey.length > 0;
  const step = draft.step + 1;

  // Seule écriture de l'assistant, à « Terminer ».
  const finish = async (
    result: WizardResult,
    options?: { focusProtocol?: boolean },
  ) => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await applyWizardWrites(
        planWizardWrites(result, managedIds, {
          sttProvider: stored.providerId,
        }),
        queryClient,
      );
      if (options?.focusProtocol) requestSettingFocus("stt-protocol");
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSaveError(t`The server could not be saved: ${message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogDescription className="text-muted-foreground text-[12px] font-medium tracking-wide uppercase">
          {kind === "stt"
            ? t`Transcription server · step ${step} of 3`
            : t`Summary server · step ${step} of 3`}
        </DialogDescription>
        <DialogTitle className="sr-only">
          {kind === "stt" ? t`Transcription server` : t`Summary server`}
        </DialogTitle>

        {draft.step === 0 ? (
          <AddressStep
            kind={kind}
            url={draft.url}
            check={check}
            managed={addressManaged}
            cleartextAccepted={draft.cleartextAccepted}
            onChange={(url) => update({ url, cleartextAccepted: false })}
            onAcceptCleartext={() => update({ cleartextAccepted: true })}
          />
        ) : draft.step === 1 ? (
          <KeyStep
            apiKey={draft.key}
            noKey={draft.noKey}
            savedKey={
              stored.apiKey ? (savedKeyFits ? "kept" : "other_server") : null
            }
            onChangeKey={(key) => update({ key })}
            onChangeNoKey={(noKey) => update({ noKey })}
          />
        ) : (
          <CheckStep
            kind={kind}
            baseUrl={draft.url.trim()}
            apiKey={apiKey}
            noKey={draft.noKey}
            onFixKey={() => update({ step: 1, key: "", noKey: false })}
            onFixAddress={() => update({ step: 0 })}
            onFinish={(result, options) => void finish(result, options)}
          />
        )}

        {saveError ? (
          <p role="alert" className="text-destructive text-[13px]">
            {saveError}
          </p>
        ) : null}
        <div className="flex justify-between gap-2">
          {draft.step > 0 ? (
            <button
              type="button"
              className={BUTTON}
              onClick={() => update({ step: (draft.step - 1) as 0 | 1 })}
            >
              <Trans>Back</Trans>
            </button>
          ) : (
            <span />
          )}
          {draft.step === 0 ? (
            <button
              type="button"
              className={PRIMARY}
              disabled={!addressReady}
              onClick={() => update({ step: 1 })}
            >
              <Trans>Continue</Trans>
            </button>
          ) : draft.step === 1 ? (
            <button
              type="button"
              className={PRIMARY}
              disabled={!keyReady}
              onClick={() => update({ step: 2 })}
            >
              <Trans>Check</Trans>
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
