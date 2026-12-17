import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";

import { describeAutoFormatError } from "./auto-format-error";

import { messages as enMessages } from "~/i18n/locales/en/messages";
import { messages as frMessages } from "~/i18n/locales/fr/messages";

// Issue 940 : une variable inconnue d'un format Automatique était signalée
// par « validation error: unknown variables: participants », en anglais.

function inLocale(locale: "en" | "fr") {
  i18n.load(locale, locale === "fr" ? frMessages : enMessages);
  i18n.activate(locale);
}

afterEach(() => {
  inLocale("en");
});

describe("describeAutoFormatError", () => {
  it("nomme la variable refusée et cite les variables permises, en français", () => {
    inLocale("fr");
    expect(
      describeAutoFormatError(
        "validation error: unknown variables: participants",
      ),
    ).toBe(
      "Le format utilise une variable inconnue\u00a0: participants. Variables permises\u00a0: language, current_date.",
    );
  });

  it("accorde au pluriel et signale aussi un filtre inconnu", () => {
    inLocale("fr");
    expect(
      describeAutoFormatError(
        "validation error: unknown variables: customer, deal; unknown filters: shout",
      ),
    ).toBe(
      "Le format utilise des variables inconnues\u00a0: customer, deal. Variables permises\u00a0: language, current_date. Filtre inconnu\u00a0: shout.",
    );
  });

  it("says the same in English", () => {
    inLocale("en");
    expect(describeAutoFormatError("unknown variables: participants")).toBe(
      "The format uses an unknown variable: participants. Allowed variables: language, current_date.",
    );
  });

  it("keeps any other error unchanged", () => {
    expect(describeAutoFormatError("parse error: unexpected end")).toBe(
      "parse error: unexpected end",
    );
  });
});
