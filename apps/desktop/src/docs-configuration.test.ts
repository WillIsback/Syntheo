import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Doc de la 0.9.0 « configuration pour tous » (story 6) : guides ouverts
// depuis les réglages, « Sur ce poste », assistant d'ajout de serveur et
// feuille de route. Vitest s'exécute depuis apps/desktop : la racine du dépôt
// est deux niveaux au-dessus.
const ROOT = join(process.cwd(), "..", "..");
const LANGS = ["fr", "en"] as const;
type Lang = (typeof LANGS)[number];

function read(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

/** Espaces insécables et retours à la ligne ramenés à une espace. */
function norm(text: string): string {
  return text.replace(/[  ]/g, " ").replace(/\s+/g, " ");
}

function frontmatter(page: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---/.exec(page);
  const fields: Record<string, string> = {};
  for (const line of (match?.[1] ?? "").split("\n")) {
    const field = /^(\w+):\s*(.*)$/.exec(line);
    if (field) fields[field[1]!] = field[2]!.replace(/^"(.*)"$/, "$1");
  }
  return fields;
}

type NavGroup = { group: string; pages: unknown[] };

function navGroup(lang: Lang, group: string): string[] {
  const config = JSON.parse(read("docs/docs.json")) as {
    navigation: {
      languages: Array<{
        language: string;
        tabs: Array<{ groups?: NavGroup[] }>;
      }>;
    };
  };
  const language = config.navigation.languages.find(
    (entry) => entry.language === lang,
  );
  for (const tab of language?.tabs ?? []) {
    const found = tab.groups?.find((entry) => entry.group === group);
    if (found) {
      return found.pages.filter(
        (page): page is string => typeof page === "string",
      );
    }
  }
  return [];
}

/** Libellé affiché par l'app : msgstr français, msgid anglais. */
function catalogHas(lang: Lang, label: string): boolean {
  const po = norm(read("apps/desktop/src/i18n/locales/fr/messages.po"));
  const quoted = JSON.stringify(norm(label));
  return po.includes(`${lang === "fr" ? "msgstr" : "msgid"} ${quoted}`);
}

describe("guides ouverts depuis les réglages", () => {
  it("docs_local_model_guide_exists_in_both_languages", () => {
    const titles = {
      fr: "Faire tourner un modèle sur votre ordinateur",
      en: "Run a model on your computer",
    };
    for (const lang of LANGS) {
      const page = read(`docs/${lang}/local-model.mdx`);
      expect(frontmatter(page).title).toBe(titles[lang]);
      expect(page).toMatch(/http:\/\/(localhost|127\.0\.0\.1):\d+\/v1/);
      expect(page).toContain(
        lang === "fr" ? "## Où vont vos données" : "## Where your data goes",
      );
      expect(page).toContain(lang === "fr" ? "## Vérifier" : "## Check");
      expect(page).toContain(`/${lang}/data-and-privacy`);
      expect(page).not.toMatch(/albert/i);
    }
    for (const [lang, group] of [
      ["fr", "Prise en main"],
      ["en", "Getting started"],
    ] as const) {
      const pages = navGroup(lang, group);
      expect(pages.indexOf(`${lang}/local-model`)).toBe(
        pages.indexOf(`${lang}/on-device-transcription`) + 1,
      );
    }
  });

  it("docs_local_model_cites_app_labels", () => {
    expect(catalogHas("fr", "J'ai déjà une adresse et une clé")).toBe(true);
    expect(catalogHas("fr", "On ne m'a pas donné de clé")).toBe(true);
    expect(catalogHas("en", "I already have an address and a key")).toBe(true);
    expect(catalogHas("en", "I was not given a key")).toBe(true);
    const fr = norm(read("docs/fr/local-model.mdx"));
    expect(fr).toContain("J'ai déjà une adresse et une clé");
    expect(fr).toContain("On ne m'a pas donné de clé");
    const en = norm(read("docs/en/local-model.mdx"));
    expect(en).toContain("I already have an address and a key");
    expect(en).toContain("I was not given a key");
  });

  it("docs_ai_providers_guide_exists_and_stays_neutral", () => {
    const titles = {
      fr: "Passer par un fournisseur d'IA",
      en: "Use an AI provider",
    };
    const heads = {
      fr: [
        "## Ce qu'il faut demander",
        "## Comment Syntheo vérifie la connexion",
        "## Où vont vos données",
      ],
      en: [
        "## What to ask for",
        "## How Syntheo checks the connection",
        "## Where your data goes",
      ],
    };
    for (const lang of LANGS) {
      const page = read(`docs/${lang}/ai-providers.mdx`);
      expect(frontmatter(page).title).toBe(titles[lang]);
      for (const head of heads[lang]) expect(page).toContain(head);
      expect(page).toMatch(/https:\/\/[^\s`|]+\/v1/);
      expect(page).toContain(`/${lang}/data-and-privacy`);
      expect(page).not.toMatch(/albert|etalab|proconnect/i);
      const pages = navGroup(
        lang,
        lang === "fr" ? "Prise en main" : "Getting started",
      );
      expect(pages.indexOf(`${lang}/ai-providers`)).toBe(
        pages.indexOf(`${lang}/local-model`) + 1,
      );
    }
  });

  it("docs_public_agent_page_is_hidden_and_builds_on_organization_server", () => {
    for (const lang of LANGS) {
      const page = read(`docs/${lang}/public-agent-access.mdx`);
      expect(frontmatter(page).hidden).toBe("true");
      expect(page).toContain(`/${lang}/organization-server#`);
      expect(page).not.toContain(
        lang === "fr" ? "### Qui y a droit" : "### Who is entitled",
      );
      const org = read(`docs/${lang}/organization-server.mdx`);
      expect(org).toContain(`/${lang}/public-agent-access`);
    }
    expect(read("docs/fr/organization-server.mdx")).not.toContain(
      "Collez la clé sous « Avancé », puis cliquez sur « Tester la connexion »",
    );
    expect(read("docs/docs.json")).not.toContain("public-agent-access");
  });

  it("docs_guide_anchors_exist", () => {
    // Ancres citées par les nouvelles pages (mint broken-links n'est pas
    // disponible hors CI).
    for (const lang of LANGS) {
      for (const page of [
        "local-model",
        "ai-providers",
        "public-agent-access",
      ]) {
        const text = read(`docs/${lang}/${page}.mdx`);
        for (const [, target, anchor] of text.matchAll(
          new RegExp(`\\]\\(/${lang}/([\\w/-]+)(?:#([\\w-]+))?\\)`, "g"),
        )) {
          const path = `docs/${lang}/${target}`;
          let body: string;
          try {
            body = read(`${path}.mdx`);
          } catch {
            body = read(`${path}.md`);
          }
          if (anchor) {
            const slugs = [...body.matchAll(/^#{2,4} (.+)$/gm)].map(([, h]) =>
              h!
                .toLowerCase()
                .normalize("NFC")
                .replace(/[«»"'’:?!.,()`/]/g, "")
                .trim()
                .replace(/\s+/g, "-"),
            );
            expect(slugs, `${page} → ${target}#${anchor}`).toContain(anchor);
          }
        }
      }
    }
  });
});

const OLD_ON_DEVICE = {
  fr: [
    "**Tester ce poste**",
    "**Télécharger les modèles",
    "**Mesurer à nouveau**",
    "**Retirer les modèles**",
    "Utiliser ce poste pour la transcription, à la place du serveur",
    "Syntheo ne transcrit rien lui-même",
  ],
  en: [
    "**Test this computer**",
    "**Download the models",
    "**Measure again**",
    "**Remove the models**",
    "Use this computer for transcription instead of the server",
    "Syntheo does not transcribe anything itself",
  ],
};
const ON_DEVICE_PAGES = [
  "ai-setup.mdx",
  "on-device-transcription.mdx",
  "conformite/rgpd.md",
  "local-transcription-service.mdx",
];

describe("« Sur ce poste »", () => {
  it("docs_on_device_describes_one_button_and_a_switch", () => {
    for (const lang of LANGS) {
      for (const page of ON_DEVICE_PAGES) {
        const text = read(`docs/${lang}/${page}`);
        for (const old of OLD_ON_DEVICE[lang]) {
          expect(text, `${lang}/${page}`).not.toContain(old);
        }
      }
      const od = norm(read(`docs/${lang}/on-device-transcription.mdx`));
      const [install, toggle, dictation] =
        lang === "fr"
          ? [
              "Installer sur ce poste",
              "Transcrire sur ce poste",
              "La dictée utilise votre serveur.",
            ]
          : [
              "Install on this computer",
              "Transcribe on this computer",
              "Dictation uses your server.",
            ];
      expect(od).toContain(`**${install}**`);
      expect(od).toContain(`**${toggle}**`);
      expect(od).toContain(dictation);
      for (const label of [install, toggle, dictation]) {
        expect(catalogHas(lang, label), label).toBe(true);
      }
    }
  });
});

describe("assistant d'ajout de serveur", () => {
  it("docs_ai_setup_describes_the_wizard_not_the_raw_form", () => {
    const fr = norm(read("docs/fr/ai-setup.mdx"));
    expect(fr).not.toContain("Clé d'API (facultative)");
    expect(fr).not.toContain("Vérifiez la clé dans « Avancé »");
    for (const label of [
      "Configurer un serveur",
      "J'ai déjà une adresse et une clé",
      "Corriger la clé",
      "Enregistrer quand même",
      "Avancé",
    ]) {
      expect(fr, label).toContain(label);
      expect(catalogHas("fr", label), label).toBe(true);
    }
    const en = norm(read("docs/en/ai-setup.mdx"));
    expect(en).not.toContain("API key (optional)");
    for (const label of [
      "Set up a server",
      "I already have an address and a key",
      "Fix the key",
      "Save anyway",
    ]) {
      expect(en, label).toContain(label);
      expect(catalogHas("en", label), label).toBe(true);
    }
  });
});

describe("feuille de route", () => {
  // Lot 8 (#759) : 0.10.0 livrée, vers sa page ; la 0.11.0 prend la suite,
  // sans nom de fournisseur, et l'aperçu des maquettes est retiré.
  it("docs_roadmap_ships_drawing_mode_and_announces_0_11_0", () => {
    const fr = read("docs/fr/roadmap.mdx");
    expect(fr).toContain(
      '<Step title="0.9.0 · Configuration pour tous · livré">',
    );
    expect(fr).toContain('<Step title="0.10.0 · Mode Dessin · livré">');
    expect(fr).toContain("/fr/drawing");
    expect(fr).toContain(
      '<Step title="0.11.0 · Vidéo dans la synthèse et transcription par fichiers · prochaine version">',
    );
    expect(fr).not.toContain("## Aperçu de la 0.10.0");
    expect(fr).not.toContain("images/roadmap/");
    const en = read("docs/en/roadmap.mdx");
    expect(en).toContain('<Step title="0.9.0 · Setup for everyone · shipped">');
    expect(en).toContain('<Step title="0.10.0 · Drawing mode · shipped">');
    expect(en).toContain("/en/drawing");
    expect(en).toContain(
      '<Step title="0.11.0 · Video in the summary and file-based transcription · next version">',
    );
    expect(en).not.toContain("## 0.10.0 preview");
    expect(en).not.toContain("images/roadmap/");
  });
});

// Story 8 : page d'installation pour un agent qui n'est pas informaticien.
describe("page d'installation", () => {
  it("docs_installation_puts_one_recommended_windows_file_first", () => {
    const cases = {
      fr: {
        rec: "(recommandé)",
        msi: "Pour les services informatiques",
        ver: "### Connaître votre version de Windows",
        warn: "### Si Windows affiche un avertissement",
        ss: [
          "Windows a protégé votre ordinateur",
          "Informations complémentaires",
          "Exécuter quand même",
        ],
      },
      en: {
        rec: "(recommended)",
        msi: "For IT departments",
        ver: "### Find your Windows version",
        warn: "### If Windows shows a warning",
        ss: ["Windows protected your PC", "More info", "Run anyway"],
      },
    };
    for (const lang of ["fr", "en"] as const) {
      const c = cases[lang];
      const page = norm(read(`docs/${lang}/desktop-installation.mdx`));
      expect(page.indexOf("## Windows")).toBeGreaterThan(-1);
      expect(page.indexOf("## Windows")).toBeLessThan(page.indexOf("## Linux"));
      for (const text of [
        c.rec,
        c.msi,
        c.ver,
        "winver",
        c.warn,
        ...c.ss,
        "William Derue",
      ]) {
        expect(page, `${lang}: ${text}`).toContain(text);
      }
      // Un seul fichier recommandé, en tête de la section Windows.
      const windows = page.slice(page.indexOf("## Windows"));
      expect(windows.indexOf("Syntheo-windows-x64-setup.exe")).toBeLessThan(
        windows.indexOf(c.ver),
      );
      expect(page.split(c.rec).length - 1).toBe(1);
    }
  });

  it("docs_installation_keeps_incoming_anchors", () => {
    for (const [lang, anchor] of [
      ["fr", "## Mettre à jour"],
      ["en", "## Update"],
    ] as const) {
      expect(read(`docs/${lang}/desktop-installation.mdx`)).toContain(anchor);
    }
  });
});

// Constat sur l'alpha 0.9.0-5 (issue 888) : la notification « Êtes-vous en
// réunion ? » apparaît sous Windows quand une visio prend le micro. L'arrêt
// à la fin de la réunion n'est pas constaté : sa ligne ne change pas.
describe("capture automatique", () => {
  it("docs_automatic_capture_matches_windows_detection", () => {
    expect(read("docs/fr/automatic-capture.mdx")).toContain(
      "| Détection du microphone | Oui | Oui |",
    );
    expect(read("docs/en/automatic-capture.mdx")).toContain(
      "| Microphone detection | Yes | Yes |",
    );
  });
});

// Mentions de version périmées (issue 882) : la version courante est la plus
// récente note du journal (packages/changelog/content/desktop/X.Y.Z.md).
function versionKey(version: string): number[] {
  return version.split(".").map(Number);
}

function compareVersions(a: string, b: string): number {
  const [x, y] = [versionKey(a), versionKey(b)];
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i]! - y[i]!;
  }
  return 0;
}

function currentVersion(): string {
  const notes = readdirSync(
    join(ROOT, "packages/changelog/content/desktop"),
  ).flatMap((file) => /^(\d+\.\d+\.\d+)\.md$/.exec(file)?.[1] ?? []);
  return notes.sort(compareVersions)[notes.length - 1]!;
}

function docPages(dir = "docs"): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return docPages(path);
      return /\.mdx?$/.test(entry.name) ? [path] : [];
    },
  );
}

describe("mentions de version", () => {
  it("docs_no_planned_release_already_shipped", () => {
    const current = currentVersion();
    const stale = docPages().flatMap((path) =>
      [...read(path).matchAll(/(\d+\.\d+\.\d+) \((?:prévue|planned)\)/g)]
        .filter((match) => compareVersions(match[1]!, current) <= 0)
        .map((match) => `${path} : ${match[0]}`),
    );
    expect(stale).toEqual([]);
  });

  // Mêmes modèles livrés depuis la 0.8.0 : la plage va jusqu'à la version
  // courante. Si models.json change, la plage s'arrête à la dernière version
  // qui livrait ces fichiers et ce test est à revoir.
  it("docs_speech_model_range_reaches_current_version", () => {
    const current = currentVersion();
    for (const path of [
      "docs/fr/french-quality.mdx",
      "docs/en/french-quality.mdx",
      "apps/speech/models/model-card.md",
    ]) {
      const ends = [
        ...norm(read(path)).matchAll(
          /Syntheo 0\.8\.0 (?:à|to) (\d+\.\d+\.\d+)/g,
        ),
      ].map((match) => match[1]);
      expect(ends.length, path).toBeGreaterThan(0);
      expect(new Set(ends), path).toEqual(new Set([current]));
    }
  });
});

// Issue 911 : première version Mac, expérimentale et non signée par Apple.
// La page d'installation le dit, avec l'ouverture forcée de macOS 15, la
// mise à jour à la main et la transcription « Sur ce poste » absente.
describe("installation sur Mac", () => {
  it("docs_installation_macos_is_experimental_and_unsigned", () => {
    const fr = norm(read("docs/fr/desktop-installation.mdx"));
    for (const text of [
      "## macOS",
      "version expérimentale",
      "Syntheo-macos-arm64.dmg",
      "Apple Silicon",
      "ni signée ni notarisée par Apple",
      "Réglages Système › Confidentialité et sécurité",
      "« Ouvrir quand même »",
      "à installer à la main",
      "« Sur ce poste » n'est pas disponible sur Mac",
      "géré par une organisation",
    ]) {
      expect(fr, text).toContain(text);
    }
    const en = norm(read("docs/en/desktop-installation.mdx"));
    for (const text of [
      "## macOS",
      "experimental version",
      "Syntheo-macos-arm64.dmg",
      "Apple Silicon",
      "neither signed nor notarized by Apple",
      "System Settings › Privacy & Security",
      '"Open Anyway"',
      "install by hand",
      '"On this computer" is not available on Mac',
      "managed by an organization",
    ]) {
      expect(en, text).toContain(text);
    }
  });
});
