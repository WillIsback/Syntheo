import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { describe, expect, it } from "vitest";

import { createI18n } from "./catalogs";

// Issue 954 : au démarrage, « automatique » (français du système) puis le
// réglage enregistré « English » lancent deux chargements. Le premier,
// dépassé, rendait l'instance sans charger le français ; la requête le
// gardait en cache comme prêt, et le retour à « automatique » activait un
// français vide : l'interface affichait les identifiants bruts.
// Fichier à part : aucun autre test n'a chargé le français avant.

describe("createI18n dépassé", () => {
  it("charge quand même son catalogue, sans l'activer", async () => {
    const stale = createI18n("fr");
    const latest = createI18n("en");
    await Promise.all([stale, latest]);
    expect(i18n.locale).toBe("en");

    i18n.activate("fr");
    expect(i18n._(msg`File`)).toBe("Fichier");
  });
});
