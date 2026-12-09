import { type DisplayLocale, resolveDisplayLocale } from "~/i18n/locales";
import { documentationUrl } from "~/shared/documentation";

// Guides de la doc ouverts depuis les réglages. Chaque lien pointe vers la
// page `docs/{fr,en}/<slug>.mdx` du dépôt : garder les slugs alignés sur
// `docs/docs.json`.

export type DocLink = Readonly<Record<DisplayLocale, string>>;

function docLink(slug: string): DocLink {
  return {
    fr: documentationUrl("fr", slug),
    en: documentationUrl("en", slug),
  };
}

/** Faire tourner un modèle sur ce poste (`docs/{fr,en}/local-model.mdx`). */
export const DOC_LOCAL_MODEL_URL = docLink("local-model");
/** Passer par un fournisseur d'IA (`docs/{fr,en}/ai-providers.mdx`). */
export const DOC_AI_PROVIDERS_URL = docLink("ai-providers");
/** Accès personnel des agents de l'État, page cachée (`docs/{fr,en}/public-agent-access.mdx`). */
export const DOC_PUBLIC_AGENT_URL = docLink("public-agent-access");

/** Langue de l'interface (`i18n.locale`) → URL ; toute autre langue que le français ouvre l'anglais. */
export function docLinkFor(link: DocLink, locale: string): string {
  return link[resolveDisplayLocale(locale, null)];
}
