import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { ImageInputSetting } from "./image-input-setting";
import { ReasoningEffortRow } from "./server-card";
import { LLM_BASE_URL_PLACEHOLDER } from "./shared";
import { PROVIDER_ID, useLlmServer } from "./use-llm-server";

import { reasoningEffortConnection } from "~/ai/reasoning-effort";
import { imageInputKey } from "~/settings/ai/shared/image-input";
import { ServerAddressForm } from "~/settings/ai/shared/server-address";
import { ModelRadioList, ServerHelp } from "~/settings/ai/shared/server-card";
import { SettingRow, SettingRows } from "~/settings/setting-row";

// « Avancé » de la synthèse : adresse et clé, liste brute des modèles
// annoncés (modèles écartés compris), lecture des images, effort de
// raisonnement, aide technique.
export function LlmAdvanced() {
  const { t } = useLingui();
  const {
    connection,
    state,
    baseUrl,
    apiKey,
    current_llm_provider,
    model,
    models,
    chooseModel,
    addressManaged,
    providerManaged,
    modelManaged,
  } = useLlmServer();
  // Demande de nouvelle détection des images, pour le serveur et le modèle
  // testés seulement (issue 768).
  const [imageRecheck, setImageRecheck] = useState<{
    key: string;
    count: number;
  } | null>(null);
  const imageKey = imageInputKey(baseUrl, model);

  return (
    <>
      <div data-setting-id="llm-server">
        <ServerAddressForm
          kind="llm"
          providerId={PROVIDER_ID}
          label={<Trans>Server address</Trans>}
          placeholder={LLM_BASE_URL_PLACEHOLDER}
          testing={state.status === "testing"}
          onTest={() => {
            // Le test de connexion refait aussi la détection des images
            // (issue 754) : le serveur a pu changer de modèle servi. Le
            // résultat gardé reste en place jusqu'à une réponse nette ; il
            // était effacé sans être refait, et la synthèse suivante partait
            // sans image (issue 768).
            if (model) {
              setImageRecheck((current) => ({
                key: imageKey,
                count: current?.key === imageKey ? current.count + 1 : 1,
              }));
            }
            connection.test();
          }}
          isCurrentProvider={current_llm_provider === PROVIDER_ID}
          // Politique d'administration (issue 916) : l'adresse imposée est
          // figée, la clé d'API se saisit toujours.
          managed={addressManaged}
          selectionManaged={providerManaged || modelManaged}
        />
      </div>
      {baseUrl || modelManaged ? (
        <div data-setting-id="llm-model">
          <ModelRadioList
            label={t`All models announced by the server`}
            models={models.map((id) => ({ id }))}
            value={model}
            disabled={modelManaged}
            onChange={chooseModel}
            footer={
              state.status === "connected" || modelManaged
                ? undefined
                : t`Test the connection to list the models served.`
            }
          />
        </div>
      ) : null}
      {baseUrl && model ? (
        <ImageInputSetting
          baseUrl={baseUrl}
          apiKey={apiKey}
          model={model}
          connected={state.status === "connected"}
          recheck={imageRecheck?.key === imageKey ? imageRecheck.count : 0}
        />
      ) : null}
      <ServerHelp>
        <p>
          <Trans>
            Syntheo works with any server that follows the OpenAI format: one
            run by your organization, by a provider, or on this computer (vLLM,
            Ollama, llama.cpp, LM Studio…). The address usually ends with /v1.
          </Trans>
        </p>
      </ServerHelp>
      <SettingRows>
        <SettingRow
          controlWidth="content"
          settingId="llm-reasoning-effort"
          title={<Trans>Reasoning effort</Trans>}
          description={
            <Trans>
              More effort gives finer summaries, but slower. Auto leaves it to
              the server.
            </Trans>
          }
        >
          {() => (
            <ReasoningEffortRow
              connection={
                baseUrl && model
                  ? reasoningEffortConnection(baseUrl, model)
                  : null
              }
            />
          )}
        </SettingRow>
      </SettingRows>
    </>
  );
}
