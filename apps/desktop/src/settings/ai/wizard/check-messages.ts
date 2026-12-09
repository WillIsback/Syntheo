import { t } from "@lingui/core/macro";

import { describeCertificateFailure } from "../shared/server-failure-label";
import type { VerifyOutcome } from "./verify";

// Textes des échecs de l'écran 3, en mots simples, et l'action proposée.

type CheckAction =
  | "fix_key"
  | "fix_address"
  | "retry"
  | "choose_model"
  | "save_anyway"
  | "advanced";

export function describeCheckFailure(
  outcome: VerifyOutcome,
  host: string,
): { text: string; action: CheckAction } {
  switch (outcome.status) {
    case "server_failed": {
      const { failure } = outcome;
      switch (failure.reason) {
        case "unauthorized":
          return {
            text: t`The server answers, but it does not accept this key. Check that you copied all of it, without spaces, or ask whoever gave it to you for a new one.`,
            action: "fix_key",
          };
        case "unreachable":
          return {
            text: t`The server does not answer at ${host}. Check the address, and that you are connected to your organization's network if it requires it.`,
            action: "fix_address",
          };
        case "certificate":
          return { text: describeCertificateFailure(), action: "retry" };
        case "not_found":
          return { text: notRecognized(), action: "fix_address" };
        case "invalid_url":
          return { text: failure.message, action: "fix_address" };
        case "rate_limited":
          return {
            text: t`The server is refusing new requests for now: this key has reached its quota. Try again later, or ask for another key.`,
            action: "retry",
          };
        case "server_error": {
          const status = failure.status ?? 500;
          return {
            text:
              status === 503
                ? t`The service is temporarily unavailable. Try again in a few minutes.`
                : t`The server ran into a problem (error ${status}). It may still be starting: wait a minute, then test again.`,
            action: "retry",
          };
        }
      }
      break;
    }
    case "stt_unknown_protocol":
      return {
        text: t`The server answers, but Syntheo does not recognize how it transcribes. Save it, then choose the protocol under “Advanced” at the bottom of the page.`,
        action: "advanced",
      };
    case "llm_no_model":
      return { text: noModel(), action: "choose_model" };
    case "llm_write_failed": {
      const { model } = outcome;
      switch (outcome.reason) {
        case "timeout":
          return {
            text: t`The model ${model} did not answer in time. The server may be busy.`,
            action: "save_anyway",
          };
        case "rate_limited":
          return {
            text: t`The server accepted the key, but this key has reached its quota for now.`,
            action: "save_anyway",
          };
        case "unavailable":
          return {
            text: t`The server accepted the key, but the model ${model} is temporarily unavailable.`,
            action: "save_anyway",
          };
        case "unauthorized":
          return describeCheckFailure(
            {
              status: "server_failed",
              failure: { ok: false, reason: "unauthorized" },
            },
            host,
          );
        case "unreachable":
          return {
            text: t`The server does not answer at ${host}. Check the address, and that you are connected to your organization's network if it requires it.`,
            action: "retry",
          };
        case "no_text":
        case "refused":
          return {
            text: t`The model ${model} did not write a sentence: it probably cannot write. Choose another one.`,
            action: "choose_model",
          };
      }
      break;
    }
    case "llm_ready":
    case "stt_ready":
      break;
  }
  return { text: "", action: "retry" };
}

function notRecognized() {
  return t`The server answers, but it is not a summary server Syntheo recognizes. Check the address: it often ends with /v1.`;
}

export function notRecognizedFor(kind: "stt" | "llm") {
  return kind === "llm"
    ? notRecognized()
    : t`The server answers, but it is not a transcription server Syntheo recognizes. Check the address with whoever gave it to you.`;
}

export function noModel() {
  return t`No model on this server could write. Ask whoever gave you the address for a chat model.`;
}
