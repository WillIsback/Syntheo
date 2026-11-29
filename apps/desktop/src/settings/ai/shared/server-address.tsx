import { Trans, useLingui } from "@lingui/react/macro";
import { useForm } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";

import {
  isCleartextRemoteUrl,
  validateProviderBaseUrl,
} from "@syntheo/provider-validation";
import { CircleNotch } from "@syntheo/ui/components/icons";
import { Button } from "@syntheo/ui/components/ui/button";

import { confirmCleartextUrl } from "./cleartext-confirmations";
import { CleartextConfirmation, CleartextNotice } from "./cleartext-warning";
import { describeProviderCredentialError } from "./provider-credential-error";
import { FieldLabel, SERVER_INPUT_CLASS } from "./server-card";
import type { ServerKind } from "./server-connection";

import {
  isKeychainAccessError,
  repairKeychainAccess,
  useAiProvidersState,
  useClearAiProvider,
  useSetAiProvider,
} from "~/settings/providers";
import { setSettingValues } from "~/settings/queries";
import { useConfigValue } from "~/shared/config";
import { SettingsAlertToast } from "~/shared/ui/settings-alert";
import { useOnDeviceStatus } from "~/stt/on-device";

type Values = { base_url: string; api_key: string };

// Adresse et clé d'un serveur. Enregistrées au fil de la saisie (après une
// courte pause), comme avant : l'adresse dans les réglages, la clé dans le
// trousseau du système (voir `providers.ts`).
export function ServerAddressForm(props: {
  kind: ServerKind;
  providerId: string;
  label: ReactNode;
  placeholder: string;
  testing: boolean;
  onTest: () => void;
  isCurrentProvider: boolean;
  /**
   * Adresse de ce fournisseur imposée par l'administration
   * (managed_settings.json, ligne `ai_provider:<kind>:<id>` gérée) :
   * l'adresse enregistrée est affichée sans champ, « Réinitialiser »
   * disparaît. La clé API reste saisissable : elle va au trousseau, la ligne
   * gérée garde une clé vide.
   */
  managed?: boolean;
  /**
   * Modèle courant imposé par l'administration : « Réinitialiser » oublie
   * l'adresse et la clé sans toucher au modèle, que le déclencheur refuserait
   * de vider (issue 710).
   */
  selectionManaged?: boolean;
}) {
  const { providers, isReady } = useAiProvidersState(props.kind);
  if (!isReady) return null;

  const stored = providers[`${props.kind}:${props.providerId}`];
  return (
    <ServerAddressFields
      key={`${props.kind}:${props.providerId}`}
      {...props}
      hasSaved={!!stored?.base_url || !!stored?.api_key}
      hasSavedAddress={!!String(stored?.base_url ?? "").trim()}
      initial={{
        base_url: String(stored?.base_url ?? ""),
        api_key: String(stored?.api_key ?? ""),
      }}
    />
  );
}

function ServerAddressFields({
  kind,
  providerId,
  label,
  placeholder,
  testing,
  onTest,
  isCurrentProvider,
  managed = false,
  selectionManaged = false,
  hasSaved,
  hasSavedAddress,
  initial,
}: {
  kind: ServerKind;
  providerId: string;
  label: ReactNode;
  placeholder: string;
  testing: boolean;
  onTest: () => void;
  isCurrentProvider: boolean;
  managed?: boolean;
  selectionManaged?: boolean;
  hasSaved: boolean;
  hasSavedAddress: boolean;
  initial: Values;
}) {
  const { t } = useLingui();
  const urlId = useId();
  const keyId = useId();
  const mutation = useSetAiProvider(kind, providerId);
  const clear = useClearAiProvider(kind, providerId);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [keychainError, setKeychainError] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Enregistrement fait dans ce formulaire : « Réinitialiser ce serveur… »
  // apparaît dès le premier enregistrement, sans attendre que la ligne
  // relue revienne en props (issue 719).
  const [savedHere, setSavedHere] = useState<boolean | null>(null);
  const showReset = savedHere ?? hasSaved;
  // HTTP clair hors de cette machine (issue 646) : une adresse déjà
  // enregistrée reste acceptée (avec le rappel permanent) ; une nouvelle
  // adresse attend la confirmation avant d'être enregistrée.
  const confirmedHttpUrl = useRef<string | null>(
    isCleartextRemoteUrl(initial.base_url) ? initial.base_url.trim() : null,
  );
  const [pendingHttpUrl, setPendingHttpUrl] = useState<string | null>(null);
  // Rappel permanent : seulement pour le serveur qui sert (issue 823), soit
  // le fournisseur sélectionné, et pour la transcription hors « Sur ce
  // poste » (sauf si l'organisation l'interdit : l'écoute part alors au
  // serveur). La confirmation avant d'enregistrer une nouvelle adresse HTTP
  // reste demandée sur toutes les cartes.
  const sttOnDevice = useConfigValue("stt_on_device");
  const onDeviceAllowed = useOnDeviceStatus().data?.allowed;
  const servesNow =
    isCurrentProvider &&
    !(kind === "stt" && sttOnDevice && onDeviceAllowed !== false);
  // L'adresse n'est figée que si la politique impose celle de ce
  // fournisseur ; un protocole ou un modèle imposé la laisse saisissable.
  const addressLocked = managed;

  const form = useForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      // Adresse imposée : seule la clé API peut changer, l'adresse
      // enregistrée est réécrite telle quelle.
      const baseUrl = (
        addressLocked ? initial.base_url : value.base_url
      ).trim();
      if (baseUrl) {
        try {
          validateProviderBaseUrl(baseUrl);
        } catch (error) {
          setUrlError(
            describeProviderCredentialError(error) ??
              t`Enter a full address, for example ${placeholder}.`,
          );
          return;
        }
      }
      setUrlError(null);
      if (
        baseUrl &&
        isCleartextRemoteUrl(baseUrl) &&
        confirmedHttpUrl.current !== baseUrl
      ) {
        setPendingHttpUrl(baseUrl);
        return;
      }
      setPendingHttpUrl(null);
      try {
        await mutation.mutateAsync({
          base_url: baseUrl,
          api_key: value.api_key.trim(),
        });
        setSavedHere(!!baseUrl || !!value.api_key.trim());
        setKeychainError(false);
      } catch (error) {
        if (isKeychainAccessError(error)) setKeychainError(true);
      }
    },
    listeners: {
      onChangeDebounceMs: 500,
      onChange: ({ formApi }) => {
        mutation.reset();
        queueMicrotask(() => void formApi.handleSubmit());
      },
    },
  });

  const repair = useMutation<void, Error>({
    mutationFn: repairKeychainAccess,
    onSuccess: async () => {
      await form.handleSubmit();
    },
  });

  const reset = async () => {
    try {
      await clear.mutateAsync();
      if (isCurrentProvider && !selectionManaged) {
        await setSettingValues(
          kind === "llm"
            ? { current_llm_provider: "", current_llm_model: "" }
            : { current_stt_model: "" },
        );
      }
      form.reset({ base_url: "", api_key: "" });
      setSavedHere(false);
      setConfirmReset(false);
      setUrlError(null);
      mutation.reset();
    } catch {
      return;
    }
  };

  const saveError =
    mutation.error && !isKeychainAccessError(mutation.error)
      ? (describeProviderCredentialError(mutation.error) ??
        mutation.error.message)
      : null;

  return (
    <>
      <SettingsAlertToast
        id={`provider-keychain-access:${kind}:${providerId}`}
        description={
          keychainError
            ? (repair.error?.message ??
              t`macOS cannot access your login Keychain. Repairing briefly locks it and asks for your Mac password before Syntheo retries this API key.`)
            : undefined
        }
        variant="error"
        lifecycle="condition-bound"
        action={
          repair.isPending
            ? undefined
            : {
                label: t`Repair Keychain Access`,
                onClick: () => repair.mutate(),
              }
        }
      />
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={urlId}>{label}</FieldLabel>
        <div className="flex gap-2">
          {addressLocked ? (
            <output
              id={urlId}
              data-testid="server-address-managed"
              className="min-w-0 flex-1 self-center truncate font-mono text-sm"
            >
              {initial.base_url}
            </output>
          ) : (
            <form.Field name="base_url">
              {(field) => (
                <input
                  id={urlId}
                  className={SERVER_INPUT_CLASS}
                  value={field.state.value}
                  placeholder={placeholder}
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={!!urlError}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
              )}
            </form.Field>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={onTest}
            disabled={testing || !hasSavedAddress}
            className="shrink-0"
          >
            {testing ? (
              <CircleNotch
                aria-hidden
                className="size-3.5 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            <Trans>Test connection</Trans>
          </Button>
        </div>
        {urlError || saveError ? (
          <p role="alert" className="text-destructive text-[13px]">
            {urlError ?? saveError}
          </p>
        ) : null}
        <form.Subscribe selector={(state) => state.values.base_url.trim()}>
          {(baseUrl) =>
            pendingHttpUrl && pendingHttpUrl === baseUrl ? (
              <CleartextConfirmation
                host={new URL(baseUrl).host}
                onConfirm={() => {
                  confirmedHttpUrl.current = baseUrl;
                  // Confirmation gardée : pas de nouvelle demande au
                  // lancement suivant (issue 665).
                  void confirmCleartextUrl(baseUrl).catch((error) =>
                    console.error(
                      "[server] failed to save the confirmation",
                      error,
                    ),
                  );
                  setPendingHttpUrl(null);
                  void form.handleSubmit();
                }}
              />
            ) : servesNow &&
              confirmedHttpUrl.current === baseUrl &&
              isCleartextRemoteUrl(baseUrl) ? (
              <CleartextNotice />
            ) : null
          }
        </form.Subscribe>
      </div>
      <details>
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm">
          <Trans>Advanced</Trans>
        </summary>
        <div className="mt-2.5 flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor={keyId}>
              <Trans>API key (optional)</Trans>
            </FieldLabel>
            <form.Field name="api_key">
              {(field) => (
                <input
                  id={keyId}
                  type="password"
                  className={SERVER_INPUT_CLASS}
                  value={field.state.value}
                  placeholder={t`Leave empty if the server has no authentication`}
                  autoComplete="off"
                  onChange={(event) => field.handleChange(event.target.value)}
                />
              )}
            </form.Field>
          </div>
          {showReset && !managed ? (
            confirmReset ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>
                  <Trans>Forget this server's address and key?</Trans>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={clear.isPending}
                  onClick={() => void reset()}
                  className="text-alert-foreground"
                >
                  <Trans>Reset</Trans>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmReset(false)}
                >
                  <Trans>Cancel</Trans>
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmReset(true)}
                className="text-alert-foreground self-start px-0 hover:bg-transparent"
              >
                <Trans>Reset this server…</Trans>
              </Button>
            )
          ) : null}
          {clear.error ? (
            <p role="alert" className="text-destructive text-[13px]">
              {clear.error.message}
            </p>
          ) : null}
        </div>
      </details>
    </>
  );
}
