import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { Streamdown } from "streamdown";
import { afterEach, describe, expect, it, vi } from "vitest";

import { streamdownIcons } from "@syntheo/ui/components/streamdown-icons";

import { safeRehypePlugins, summaryRehypePlugins } from "./safe-markdown";

import { messages as englishMessages } from "~/i18n/locales/en/messages";
import { messages as frenchMessages } from "~/i18n/locales/fr/messages";
import { streamdownComponents } from "~/session/components/streamdown";

// Issue 810 : un lien refusé affichait « [blocked] » et une info-bulle
// anglaise « Blocked URL: … », en interface française comme anglaise. Il ne
// garde plus que son texte. Rendu réel (Streamdown et plugins de
// safe-markdown), vrai Lingui, vrais catalogues.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

const VIEWS = [
  ["chat", safeRehypePlugins],
  ["synthèse", summaryRehypePlugins],
] as const;

const LOCALES = [
  ["fr", frenchMessages],
  ["en", englishMessages],
] as const;

function renderIn(
  locale: (typeof LOCALES)[number],
  rehypePlugins: (typeof VIEWS)[number][1],
  markdown: string,
) {
  const [code, messages] = locale;
  i18n.load(code, messages);
  i18n.activate(code);
  return render(
    <I18nProvider i18n={i18n}>
      <Streamdown
        icons={streamdownIcons}
        components={streamdownComponents as never}
        rehypePlugins={rehypePlugins}
        mode="static"
        isAnimating={false}
        controls={false}
        linkSafety={{ enabled: false }}
      >
        {markdown}
      </Streamdown>
    </I18nProvider>,
  );
}

const BLOCKED = [
  ["javascript", "javascript:alert(1)"],
  ["vbscript", "vbscript:msgbox(1)"],
  ["file", "file:///etc/passwd"],
  ["data", "data:text/html;base64,PGI+"],
] as const;

describe("lien refusé : texte seul (issue 810)", () => {
  afterEach(() => {
    cleanup();
    i18n.activate("en");
  });

  describe.each(LOCALES)("interface %s", (...locale) => {
    describe.each(VIEWS)("%s", (_view, plugins) => {
      it.each(BLOCKED)("adresse %s en Markdown", (_label, href) => {
        const { container } = renderIn(
          locale,
          plugins,
          `Avant [le lien](${href}) après`,
        );
        expect(container.querySelector("a")).toBeNull();
        expect(container.querySelector("[title]")).toBeNull();
        expect(container.textContent?.replace(/\s+/g, " ").trim()).toBe(
          "Avant le lien après",
        );
      });

      it.each(BLOCKED)("adresse %s en HTML brut", (_label, href) => {
        const { container } = renderIn(
          locale,
          plugins,
          `<p>Avant <a href="${href}">le lien</a> après</p>`,
        );
        expect(container.querySelector("a")).toBeNull();
        expect(container.querySelector("[title]")).toBeNull();
        expect(container.textContent).not.toMatch(/blocked/i);
        expect(container.textContent).toContain("le lien");
      });

      // Liste des adresses acceptées inchangée : un lien web reste un lien.
      it("un lien https reste un lien", () => {
        const { container } = renderIn(
          locale,
          plugins,
          "[Syntheo](https://exemple.test/page)",
        );
        expect(container.textContent).not.toMatch(/blocked/i);
        expect(
          container
            .querySelector('[href="https://exemple.test/page"]')
            ?.textContent?.trim(),
        ).toBe("Syntheo");
      });
    });
  });
});
