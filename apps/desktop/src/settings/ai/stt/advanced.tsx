import { Trans, useLingui } from "@lingui/react/macro";
import { useId } from "react";

import { cn } from "@syntheo/utils";

import { OnDeviceAdvanced } from "./on-device-advanced";
import {
  STT_NEMO_SPEECH_BASE_URL_PLACEHOLDER,
  STT_OPENAI_BASE_URL_PLACEHOLDER,
} from "./shared";
import { useSttServer } from "./use-stt-server";

import { ServerAddressForm } from "~/settings/ai/shared/server-address";
import { ModelRadioList, ServerHelp } from "~/settings/ai/shared/server-card";
import { STT_SERVER_PROTOCOLS } from "~/settings/ai/shared/server-connection";
import { requestSettingFocus } from "~/settings/setting-focus";
import { isOnDeviceInstallable, useOnDeviceStatus } from "~/stt/on-device";

// « Avancé » de la transcription : adresse et clé, protocole, modèles, aide
// technique, puis le détail de « Sur ce poste ».
export function SttAdvanced() {
  const { t } = useLingui();
  const protocolLabelId = useId();
  const {
    connection,
    state,
    baseUrl,
    providerId,
    current_stt_provider,
    addressManaged,
    providerManaged,
    modelManaged,
    protocols,
    model,
    models,
    chooseModel,
    chooseProtocol,
    detected,
    detectedLabel,
    canAdoptDetected,
    adoptDetected,
  } = useSttServer();
  const onDeviceInstallable = isOnDeviceInstallable(useOnDeviceStatus().data);

  return (
    <>
      <div data-setting-id="stt-server">
        <ServerAddressForm
          kind="stt"
          providerId={providerId}
          label={<Trans>Server address</Trans>}
          placeholder={
            providerId === "nvidia"
              ? STT_NEMO_SPEECH_BASE_URL_PLACEHOLDER
              : STT_OPENAI_BASE_URL_PLACEHOLDER
          }
          testing={state.status === "testing"}
          onTest={connection.test}
          isCurrentProvider={current_stt_provider === providerId}
          managed={addressManaged}
          selectionManaged={modelManaged}
        />
      </div>
      <div data-setting-id="stt-protocol" className="flex flex-col gap-2">
        <span
          id={protocolLabelId}
          className="text-muted-foreground text-[13px] font-medium"
        >
          <Trans>Protocol</Trans>
          {detected === providerId ? (
            <span className="text-accent-foreground">
              {" · "}
              <Trans>detected automatically</Trans>
            </span>
          ) : null}
        </span>
        <div
          role="radiogroup"
          aria-labelledby={protocolLabelId}
          className="flex flex-wrap gap-1.5"
        >
          {STT_SERVER_PROTOCOLS.map((id) => {
            const checked = id === providerId;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={providerManaged}
                title={protocols[id].hint}
                onClick={() => chooseProtocol(id)}
                className={cn([
                  "focus-visible:ring-ring rounded-md border px-2.5 py-0.5 text-[13px] transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
                  checked
                    ? "border-primary bg-accent text-accent-foreground font-medium"
                    : "border-border text-muted-foreground",
                  !checked && !providerManaged && "hover:bg-muted",
                  providerManaged && "cursor-not-allowed",
                  providerManaged && !checked && "opacity-60",
                ])}
              >
                {protocols[id].label}
              </button>
            );
          })}
        </div>
        {providerId === "nvidia" &&
        state.status === "connected" &&
        state.speakerDiarization === false ? (
          <p
            data-testid="stt-no-diarization"
            className="text-muted-foreground text-[13px]"
          >
            <Trans>
              This server has no diarization model loaded: transcripts will not
              tell speakers apart.
            </Trans>
          </p>
        ) : null}
        {canAdoptDetected ? (
          <p className="text-muted-foreground text-[13px]">
            {t`This server answers as ${detectedLabel}.`}{" "}
            <button
              type="button"
              onClick={() => void adoptDetected()}
              className="text-primary underline underline-offset-[3px]"
            >
              <Trans>Use this protocol</Trans>
            </button>
          </p>
        ) : null}
      </div>
      {baseUrl || modelManaged ? (
        <div data-setting-id="stt-model">
          <ModelRadioList
            key={providerId}
            label={t`Model`}
            models={models}
            value={model}
            disabled={modelManaged}
            onChange={chooseModel}
            footer={
              providerId === "nvidia"
                ? t`The server transcribes with the model it loaded, whatever the model chosen here.`
                : state.status === "connected" || modelManaged
                  ? undefined
                  : t`Test the connection to list the models served.`
            }
          />
        </div>
      ) : null}
      <ServerHelp>
        <p>
          <Trans>
            OpenAI: a server that speaks the OpenAI speech protocol (vLLM,
            speaches, faster-whisper-server), for example
            http://localhost:8000/v1. Live transcription uses /v1/realtime,
            imported files /v1/audio/transcriptions.
          </Trans>
        </p>
        <p>
          <Trans>
            NVIDIA NeMo-Speech.cpp: your nemo-speech serve server, for example
            http://localhost:9000. Live transcription uses its realtime
            WebSocket; imported files go through /v1/audio/transcriptions, with
            the WebSocket as a fallback. NVIDIA's hosted gRPC endpoint is not
            supported.
          </Trans>
        </p>
        <p>
          <Trans>
            The API key is optional for servers without authentication. It is
            kept in your system keychain.
          </Trans>
        </p>
        {onDeviceInstallable ? (
          <button
            type="button"
            data-setting-id="stt-local-service"
            onClick={() => requestSettingFocus("stt-on-device-module")}
            className="text-primary self-start underline underline-offset-[3px]"
          >
            <Trans>No server yet? Transcribe on this computer</Trans>
          </button>
        ) : null}
      </ServerHelp>
      {onDeviceInstallable ? (
        <div data-setting-id="stt-on-device-advanced">
          <OnDeviceAdvanced />
        </div>
      ) : null}
    </>
  );
}
