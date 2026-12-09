import { Trans, useLingui } from "@lingui/react/macro";
import { useId } from "react";

import type { AddressCheck } from "./address";
import type { WizardKind } from "./open";

// Écran 1 : l'adresse du serveur, jugée à la frappe en mots simples.

export function AddressStep({
  kind,
  url,
  check,
  managed,
  cleartextAccepted,
  onChange,
  onAcceptCleartext,
}: {
  kind: WizardKind;
  url: string;
  check: AddressCheck;
  managed: boolean;
  cleartextAccepted: boolean;
  onChange: (url: string) => void;
  onAcceptCleartext: () => void;
}) {
  const { t } = useLingui();
  const inputId = useId();
  const hintId = useId();

  if (managed) {
    return (
      <div className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">
          <Trans>What is the server address?</Trans>
        </h2>
        <p className="font-mono text-[13px] break-all">{url}</p>
        <p className="text-muted-foreground text-[13px]">
          <Trans>Address set by your administrator.</Trans>
        </p>
      </div>
    );
  }

  let feedback: { tone: "good" | "bad"; text: string } | null = null;
  if (check.kind === "ok") {
    feedback = { tone: "good", text: t`Address looks right` };
  } else if (check.kind === "invalid") {
    const texts = {
      not_a_url: t`This is not a full address. It must start with https://`,
      not_https: t`The address must start with https://`,
      public_http: t`This address is not encrypted and leads outside your network. Ask for the https:// address.`,
      credentials: t`Remove the user name, password or anything after “?” from the address.`,
    };
    feedback = { tone: "bad", text: texts[check.problem] };
  }

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">
        <Trans>What is the server address?</Trans>
      </h2>
      <label htmlFor={inputId} className="text-[13px] font-medium">
        <Trans>Address</Trans>
      </label>
      <input
        id={inputId}
        type="url"
        value={url}
        placeholder="https://"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
        className="border-input bg-background rounded-md border px-3 py-2 text-[13px]"
      />
      <p id={hintId} className="text-muted-foreground text-[13px]">
        <Trans>
          It was given to you by your IT department or your provider, often by
          email. It starts with https:// and often ends with /v1. Copy it
          exactly as it is.
        </Trans>
      </p>
      {feedback ? (
        <p
          role="status"
          className={
            feedback.tone === "good"
              ? "text-accent-foreground text-[13px]"
              : "text-destructive text-[13px]"
          }
        >
          {feedback.text}
        </p>
      ) : null}
      {check.kind === "cleartext" ? (
        <div className="bg-alert text-alert-foreground flex flex-col gap-2 rounded-md px-3 py-2 text-[13px]">
          <p>
            {kind === "llm"
              ? t`Unencrypted address (http). Your notes would travel in clear text: ask for the https:// address if there is one.`
              : t`Unencrypted address (http). The audio of your meetings would travel in clear text: ask for the https:// address if there is one.`}
          </p>
          {cleartextAccepted ? null : (
            <div>
              <button
                type="button"
                onClick={onAcceptCleartext}
                className="border-border hover:bg-muted rounded-md border px-2.5 py-1"
              >
                <Trans>Use this address anyway</Trans>
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
