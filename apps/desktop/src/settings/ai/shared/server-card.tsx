import { Trans, useLingui } from "@lingui/react/macro";
import { type ReactNode, useId, useRef, useState } from "react";

import { CircleNotch } from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import type { ServerConnectionState, ServerFailure } from "./server-connection";
import {
  describeCertificateFailure,
  useServerFailureLabel,
} from "./server-failure-label";

// Briques de la « carte serveur » (identite.md) : une carte par serveur,
// adresse en mono, « Tester la connexion », pastille d'état, modèles en
// boutons radio, « Avancé » replié.

export function ServerCard({
  title,
  status,
  children,
}: {
  title: ReactNode;
  status: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="border-border bg-card flex flex-col gap-3.5 rounded-[14px] border px-5 py-[18px]"
      data-server-card
    >
      <div className="flex flex-wrap items-center gap-2.5 text-sm">
        <h3 className="font-semibold">{title}</h3>
        {status}
      </div>
      {children}
    </section>
  );
}

export function ServerStatusChip({
  state,
  connectedLabel,
  hasKey = true,
}: {
  state: ServerConnectionState;
  connectedLabel?: string;
  /** Une clé est enregistrée : un refus est une clé refusée (issue 945). */
  hasKey?: boolean;
}) {
  const { t } = useLingui();
  const failureLabel = useServerFailureLabel();
  const chip = (tone: "good" | "bad" | "wait", label: string, busy = false) => (
    <span
      role="status"
      className={cn([
        "inline-flex items-center gap-[7px] rounded-full px-2.5 py-0.5 text-[13px] font-medium",
        tone === "good" && "bg-accent text-accent-foreground",
        tone === "bad" && "bg-alert text-alert-foreground",
        tone === "wait" && "bg-muted text-muted-foreground",
      ])}
    >
      {busy ? (
        <CircleNotch
          aria-hidden
          className="size-3.5 animate-spin motion-reduce:animate-none"
        />
      ) : (
        <i aria-hidden className="size-[7px] rounded-full bg-current" />
      )}
      {label}
    </span>
  );

  switch (state.status) {
    case "unconfigured":
      return chip("wait", t`No server yet`);
    case "untested":
      return chip("wait", t`Not tested`);
    case "testing":
      return chip("wait", t`Testing…`, true);
    case "connected":
      return chip(
        "good",
        connectedLabel ?? t`Connected · ${state.latencyMs} ms`,
      );
    case "failed":
      return chip("bad", failureLabel(state.failure, hasKey));
  }
}

export function ServerFailureBanner({
  kind,
  failure,
  baseUrl,
  keyMissing = false,
  managed = false,
}: {
  kind: "stt" | "llm";
  failure: ServerFailure;
  baseUrl: string;
  /** Refus d'un serveur sans clé enregistrée : la clé manque (issue 939). */
  keyMissing?: boolean;
  /** Tout est imposé : « Modifier » n'existe pas (issue 945). */
  managed?: boolean;
}) {
  const { t } = useLingui();
  const host = displayHost(baseUrl);
  let message: string;
  switch (failure.reason) {
    case "invalid_url":
      message = failure.message;
      break;
    case "certificate":
      message = describeCertificateFailure();
      break;
    case "unreachable":
      message = t`The server did not answer at ${host}. Check the address, and that you are connected to your organization's network if it requires it, then test again.`;
      break;
    case "unauthorized":
      message = keyMissing
        ? t`This server asks for a key. Enter the one you were given.`
        : managed
          ? t`The server refused the key. Check that you copied all of it, or ask for a new one, then click “Enter the key”.`
          : t`The server refused the key. Check that you copied all of it, or ask for a new one, then click “Edit”.`;
      break;
    case "rate_limited":
      message = t`The server is refusing new requests for now: this key has reached its quota. Try again later, or ask for another key.`;
      break;
    case "server_error": {
      const status = failure.status ?? 500;
      message =
        status === 503
          ? t`The service is temporarily unavailable. Try again in a few minutes.`
          : t`The server ran into a problem (error ${status}). It may still be starting: wait a minute, then test again.`;
      break;
    }
    case "not_found":
      message =
        kind === "llm"
          ? t`The server answers, but not as a summary server. Check the address with whoever gave it to you.`
          : t`The server answers, but not as a transcription server. Check the address with whoever gave it to you.`;
      break;
  }

  return (
    <div
      role="alert"
      className="border-alert-border bg-alert text-alert-foreground rounded-[10px] border px-3.5 py-2.5 text-sm"
    >
      {message}
    </div>
  );
}

export function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="text-muted-foreground text-[13px] font-medium"
    >
      {children}
    </label>
  );
}

export const SERVER_INPUT_CLASS =
  "border-input bg-card focus-visible:ring-ring h-auto w-full rounded-[10px] border px-3 py-2 font-mono text-sm shadow-none";

export type ModelOption = { id: string; hint?: string };

export function ModelRadioList({
  label,
  models,
  value,
  onChange,
  footer,
  disabled = false,
}: {
  label: string;
  models: readonly ModelOption[];
  value: string;
  onChange: (model: string) => void;
  footer?: ReactNode;
  /** Modèle imposé par l'administration : affiché, pas modifiable. */
  disabled?: boolean;
}) {
  const labelId = useId();
  const { t } = useLingui();
  const isKnown = models.some((model) => model.id === value);
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState(isKnown ? "" : value);
  const showCustom = custom || (!!value && !isKnown) || models.length === 0;
  // Le nom saisi n'est enregistré qu'à la validation du champ (Entrée ou
  // perte du focus), pas à chaque frappe (issue 803) : chaque nom
  // intermédiaire devenait le modèle choisi et relançait la détection des
  // images. Un champ ouvert puis quitté sans saisie ne change rien.
  const radiosRef = useRef<HTMLDivElement>(null);
  const edited = useRef(false);
  const commitDraft = () => {
    if (!edited.current) return;
    edited.current = false;
    const next = draft.trim();
    if (next !== value) onChange(next);
  };

  return (
    <div className="flex flex-col gap-2">
      <span
        id={labelId}
        className="text-muted-foreground text-[13px] font-medium"
      >
        {label}
      </span>
      {models.length > 0 ? (
        <div
          ref={radiosRef}
          role="radiogroup"
          aria-labelledby={labelId}
          className="flex flex-col gap-1.5"
        >
          {models.map((model) => {
            const checked = model.id === value;
            return (
              <button
                key={model.id}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={disabled}
                onClick={() => {
                  edited.current = false;
                  setCustom(false);
                  setDraft("");
                  onChange(model.id);
                }}
                className={cn([
                  "focus-visible:ring-ring flex w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-hidden disabled:cursor-not-allowed",
                  checked
                    ? "border-primary bg-accent"
                    : "border-border bg-background",
                  !checked && !disabled && "hover:bg-muted",
                  disabled && !checked && "opacity-60",
                ])}
              >
                <span
                  aria-hidden
                  className={cn([
                    "grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]",
                    checked ? "border-primary" : "border-input",
                  ])}
                >
                  {checked ? (
                    <span className="bg-primary size-2 rounded-full" />
                  ) : null}
                </span>
                <span className="min-w-0 truncate font-mono text-[13.5px] font-medium">
                  {model.id}
                </span>
                {model.hint ? (
                  <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                    {model.hint}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {showCustom ? (
        <input
          aria-label={t`Model name`}
          // Même aspect désactivé que le protocole imposé (issue 710).
          className={cn([
            SERVER_INPUT_CLASS,
            disabled && "cursor-not-allowed opacity-60",
          ])}
          disabled={disabled}
          value={disabled ? value : draft}
          placeholder={t`Model name served by your server`}
          onChange={(event) => {
            edited.current = true;
            setCustom(true);
            setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitDraft();
            }
          }}
          onBlur={(event) => {
            // Quitter le champ pour cliquer un modèle de la liste : c'est ce
            // modèle qui est retenu, le nom saisi n'est pas enregistré avant.
            const target = event.relatedTarget;
            if (target instanceof Node && radiosRef.current?.contains(target)) {
              return;
            }
            commitDraft();
          }}
        />
      ) : null}
      <p className="text-muted-foreground text-[13px]">
        {footer}
        {!showCustom && !disabled ? (
          <>
            {footer ? " " : null}
            <button
              type="button"
              onClick={() => setCustom(true)}
              className="text-primary underline underline-offset-[3px]"
            >
              <Trans>Enter another name</Trans>
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}

export function ServerHelp({ children }: { children: ReactNode }) {
  return (
    <details className="group">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm">
        <Trans>Help</Trans>
      </summary>
      <div className="text-muted-foreground mt-2.5 flex flex-col gap-2 text-sm">
        {children}
      </div>
    </details>
  );
}

// Nom du serveur seul, sans le chemin (`/v1`…) : le message reste lisible
// pour qui ne connaît pas l'API.
function displayHost(baseUrl: string) {
  try {
    const url = new URL(baseUrl);
    return url.host;
  } catch {
    return baseUrl;
  }
}
