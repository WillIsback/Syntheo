import { t } from "@lingui/core/macro";

import {
  ProviderCredentialError,
  type ProviderCredentialErrorCode,
} from "@syntheo/provider-validation";

// Message traduit d'un refus de `@syntheo/provider-validation` : le paquet ne
// donne qu'un code (et un message anglais de repli pour les journaux).
export function describeProviderCredentialErrorCode(
  code: ProviderCredentialErrorCode,
): string {
  switch (code) {
    case "invalid_url":
      return t`Enter a valid base URL.`;
    case "url_with_credentials":
      return t`Enter a base URL without credentials or query parameters.`;
    case "https_required":
      return t`This address is not encrypted and leads outside your network. Ask for the https:// address.`;
    case "invalid_api_key":
      return t`Enter a valid key.`;
    case "key_rejected":
      return t`The server refused this key. Check that you copied all of it, or ask for a new one.`;
    case "rate_limited":
      return t`The server is limiting checks for now. Try again in a few moments.`;
    case "verification_unavailable":
      return t`This key could not be checked with the server. Check your connection and try again.`;
    case "key_not_confirmed":
      return t`The server did not confirm this key. Check the key and your connection.`;
    case "network":
      return t`This key could not be verified. Check your connection and try again.`;
  }
}

/** Message traduit d'une erreur de `@syntheo/provider-validation`, sinon `null`. */
export function describeProviderCredentialError(error: unknown): string | null {
  return error instanceof ProviderCredentialError
    ? describeProviderCredentialErrorCode(error.code)
    : null;
}
