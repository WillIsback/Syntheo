import { useEffect } from "react";

import { ServerWizardDialog } from "./dialog";
import { useServerWizard } from "./open";

import { useIntelligenceDisabled } from "~/settings/managed";

// Monte l'assistant ouvert, s'il y en a un. La synthèse coupée par
// l'administration ne s'ouvre pas : l'assistant se referme aussitôt.
export function ServerWizardHost() {
  const kind = useServerWizard((state) => state.kind);
  const start = useServerWizard((state) => state.start);
  const close = useServerWizard((state) => state.close);
  const { managed } = useIntelligenceDisabled();
  const refused = kind === "llm" && managed;

  useEffect(() => {
    if (refused) close();
  }, [refused, close]);

  if (!kind || refused) return null;
  return (
    <ServerWizardDialog
      key={`${kind}:${start}`}
      kind={kind}
      start={start}
      onClose={close}
    />
  );
}
