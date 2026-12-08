import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

import {
  DOC_AI_PROVIDERS_URL,
  DOC_LOCAL_MODEL_URL,
  DOC_PUBLIC_AGENT_URL,
  docLinkFor,
  type DocLink,
} from "./doc-links";

// Nom de la plateforme publique que l'app ne doit jamais citer (anti-objectif
// de la spec 0.9.0). Écrit à l'envers pour que ce test ne le cite pas non
// plus.
const PUBLIC_PLATFORM = "trebla".split("").reverse().join("");
const PUBLIC_PLATFORM_RE = new RegExp(`\\b${PUBLIC_PLATFORM}\\b`, "i");

const LINKS: DocLink[] = [
  DOC_LOCAL_MODEL_URL,
  DOC_AI_PROVIDERS_URL,
  DOC_PUBLIC_AGENT_URL,
];

it("doc_links_point_to_the_three_guides_in_each_language", () => {
  expect(DOC_LOCAL_MODEL_URL).toEqual({
    fr: "https://docs.syntheo.studio/fr/local-model",
    en: "https://docs.syntheo.studio/en/local-model",
  });
  expect(DOC_AI_PROVIDERS_URL).toEqual({
    fr: "https://docs.syntheo.studio/fr/ai-providers",
    en: "https://docs.syntheo.studio/en/ai-providers",
  });
  expect(DOC_PUBLIC_AGENT_URL).toEqual({
    fr: "https://docs.syntheo.studio/fr/public-agent-access",
    en: "https://docs.syntheo.studio/en/public-agent-access",
  });
});

it("doc_link_follows_the_interface_language", () => {
  expect(docLinkFor(DOC_AI_PROVIDERS_URL, "fr")).toBe(
    "https://docs.syntheo.studio/fr/ai-providers",
  );
  expect(docLinkFor(DOC_AI_PROVIDERS_URL, "fr-FR")).toBe(
    "https://docs.syntheo.studio/fr/ai-providers",
  );
  expect(docLinkFor(DOC_AI_PROVIDERS_URL, "de")).toBe(
    "https://docs.syntheo.studio/en/ai-providers",
  );
});

it("doc_links_are_https_and_never_name_the_public_platform", () => {
  for (const link of LINKS) {
    for (const url of Object.values(link)) {
      expect(url.startsWith("https://")).toBe(true);
      expect(url).not.toMatch(PUBLIC_PLATFORM_RE);
    }
  }
});

// Anti-objectif de la spec : l'app ne nomme jamais la plateforme publique.
it("app_sources_never_name_the_public_platform", () => {
  const root = process.cwd();
  const src = join(root, "src");
  const generated = (path: string) =>
    /\.gen\.tsx?$/.test(path) || /[/\\]messages\.ts$/.test(path);
  const isSource = (path: string) =>
    /\.(?:tsx?|po)$/.test(path) && !/\.test\./.test(path) && !generated(path);
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (
        isSource(path) &&
        PUBLIC_PLATFORM_RE.test(readFileSync(path, "utf8"))
      ) {
        offenders.push(relative(root, path));
      }
    }
  };
  walk(src);
  expect(offenders).toEqual([]);
});
