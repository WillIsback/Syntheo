import { Trans } from "@lingui/react/macro";

import { Button } from "@syntheo/ui/components/ui/button";

import { openServerWizard } from "~/settings/ai/wizard/open";
import { useTabs } from "~/store/zustand/tabs";

export function ConfigError({ keyMissing = false }: { keyMissing?: boolean }) {
  const openNew = useTabs((state) => state.openNew);

  // Serveur sans clé que la sonde voit refuser (issue 949) : seule la clé
  // manque, le bouton mène à sa saisie comme sur l'accueil.
  if (keyMissing) {
    return (
      <div
        role="alert"
        className="flex h-full min-h-[400px] flex-col items-center justify-center px-6"
      >
        <div className="mb-6 flex max-w-md flex-col gap-2 text-center">
          <p className="text-base font-medium">
            <Trans>The summary server needs a key</Trans>
          </p>
          <p className="text-muted-foreground text-sm leading-relaxed">
            <Trans>
              The summary server is set up; only its key is missing to generate
              a summary of this transcript.
            </Trans>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            className="shadow-none"
            onClick={() => openServerWizard("llm", { step: "key" })}
          >
            <Trans>Enter the key</Trans>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex h-full min-h-[400px] flex-col items-center justify-center px-6"
    >
      <div className="mb-6 flex max-w-md flex-col gap-2 text-center">
        <p className="text-base font-medium">
          <Trans>Set up AI summaries</Trans>
        </p>
        <p className="text-muted-foreground text-sm leading-relaxed">
          <Trans>
            Connect a summary server to generate a summary of this transcript.
          </Trans>
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          className="shadow-none"
          onClick={() =>
            openNew({ type: "settings", state: { tab: "intelligence" } })
          }
        >
          <Trans>Set up the model</Trans>
        </Button>
      </div>
    </div>
  );
}
