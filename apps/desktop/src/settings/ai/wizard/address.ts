import {
  isCleartextRemoteUrl,
  ProviderCredentialError,
  validateProviderBaseUrl,
} from "@syntheo/provider-validation";

// Écran 1 de l'assistant : l'adresse saisie, jugée en mots simples. Une
// adresse en HTTP clair hors de ce poste est acceptée mais signalée
// (confirmation à la fin de l'assistant).

export type AddressCheck =
  | { kind: "empty" }
  | { kind: "ok"; url: string }
  | { kind: "cleartext"; url: string; host: string }
  | {
      kind: "invalid";
      problem: "not_a_url" | "not_https" | "public_http" | "credentials";
    };

export function checkWizardAddress(raw: string): AddressCheck {
  const url = raw.trim();
  if (!url) return { kind: "empty" };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "invalid", problem: "not_a_url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { kind: "invalid", problem: "not_https" };
  }
  try {
    validateProviderBaseUrl(url);
  } catch (error) {
    const code = error instanceof ProviderCredentialError ? error.code : null;
    if (code === "https_required") {
      return { kind: "invalid", problem: "public_http" };
    }
    if (code === "url_with_credentials") {
      return { kind: "invalid", problem: "credentials" };
    }
    return { kind: "invalid", problem: "not_a_url" };
  }
  if (isCleartextRemoteUrl(url)) {
    return { kind: "cleartext", url, host: parsed.host };
  }
  return { kind: "ok", url };
}
