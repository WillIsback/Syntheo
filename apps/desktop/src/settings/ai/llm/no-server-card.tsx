import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import { commands as openerCommands } from "@syntheo/plugin-opener2";

import {
  DOC_AI_PROVIDERS_URL,
  DOC_LOCAL_MODEL_URL,
  DOC_PUBLIC_AGENT_URL,
  type DocLink,
  docLinkFor,
} from "~/settings/ai/shared/doc-links";
import { ServerCard } from "~/settings/ai/shared/server-card";
import { openServerWizard } from "~/settings/ai/wizard/open";
import { formatVram, useDedicatedGpu } from "~/stt/dedicated-gpu";

// Synthèse sans serveur (0.9.0, story 5) : « Comment obtenir vos synthèses ? »
// Trois chemins simples, dans cet ordre : une adresse et une clé déjà
// données (assistant), un modèle sur ce poste (seulement avec une carte
// graphique de 8 Go ou plus), un fournisseur d'IA. Aucun nom de fournisseur
// ni d'administration.

const BUTTON =
  "border-border hover:bg-muted self-start rounded-md border px-2.5 py-1 text-[13px]";

function Option({
  title,
  detail,
  children,
  action,
}: {
  title: ReactNode;
  detail?: ReactNode;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="border-border flex flex-col gap-1.5 rounded-md border px-3.5 py-3">
      <h4 className="text-[14px] font-semibold">{title}</h4>
      {detail ? (
        <p className="text-accent-foreground text-[13px] font-medium">
          {detail}
        </p>
      ) : null}
      <p className="text-muted-foreground text-[13px]">{children}</p>
      {action}
    </div>
  );
}

export function LlmNoServerCard() {
  const { t, i18n } = useLingui();
  const gpu = useDedicatedGpu();
  const size =
    gpu.vramBytes === null ? "" : formatVram(gpu.vramBytes, i18n.locale);
  const open = (link: DocLink) => {
    void openerCommands
      .openUrl(docLinkFor(link, i18n.locale))
      .catch((error) =>
        console.error("[settings] failed to open the guide", error),
      );
  };

  return (
    <ServerCard
      title={<Trans>How do you want to get your summaries?</Trans>}
      status={null}
    >
      <p className="text-muted-foreground text-[13px]">
        <Trans>
          The summary is written by an AI model that runs on a server. Choose
          where it will come from.
        </Trans>
      </p>
      <div className="flex flex-col gap-2.5">
        <Option
          title={<Trans>I already have an address and a key</Trans>}
          action={
            <button
              type="button"
              className={BUTTON}
              onClick={() => openServerWizard("llm")}
            >
              <Trans>Set up</Trans>
            </button>
          }
        >
          <Trans>
            Someone gave them to you: IT department, provider, organization.
          </Trans>
        </Option>
        {gpu.sufficient && gpu.vramBytes !== null ? (
          <Option
            title={<Trans>Run a model on this computer</Trans>}
            detail={t`${size} graphics card detected`}
            action={
              <button
                type="button"
                className={BUTTON}
                onClick={() => open(DOC_LOCAL_MODEL_URL)}
              >
                <Trans>See the guide</Trans>
              </button>
            }
          >
            <Trans>
              Your computer can run its own model with free software. The guide
              shows how to connect it to Syntheo.
            </Trans>
          </Option>
        ) : null}
        <Option
          title={<Trans>Use an AI provider</Trans>}
          action={
            <button
              type="button"
              className={BUTTON}
              onClick={() => open(DOC_AI_PROVIDERS_URL)}
            >
              <Trans>See compatible providers</Trans>
            </button>
          }
        >
          <Trans>
            Some providers offer an address and a key that work with Syntheo.
            The guide explains what to ask them and how to check the connection.
          </Trans>
        </Option>
      </div>
      <p className="text-muted-foreground text-[13px]">
        <Trans>
          Your notes only go to the server you choose, and Syntheo checks the
          connection before using it.
        </Trans>
      </p>
      <p className="text-muted-foreground text-[12px]">
        <Trans>Are you a French civil servant?</Trans>{" "}
        <button
          type="button"
          className="text-primary underline underline-offset-[3px]"
          onClick={() => open(DOC_PUBLIC_AGENT_URL)}
        >
          <Trans>Connect your personal access</Trans>
        </button>
      </p>
    </ServerCard>
  );
}
