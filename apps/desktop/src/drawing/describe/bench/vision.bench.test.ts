import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Banc 12c (issue 971, demande de William) : le modèle de la synthèse lit-il
// vraiment les images jointes ? Trois images fictives portent des faits
// absents de la note ; la synthèse doit les reprendre. Témoin : la même
// requête sans les images, où ces faits ne peuvent pas apparaître.
// Hors CI : SYNTHEO_VISION_BENCH_SVG_DIR écrit les images en SVG (PNG tirés
// hors du dépôt, rsvg-convert) ; SYNTHEO_VISION_BENCH_OUT lance le banc sur
// SYNTHEO_VISION_BENCH_IMAGES. Serveur : VLLM_BASE_URL, VLLM_API_KEY.

const OUT = process.env.SYNTHEO_VISION_BENCH_OUT;
const SVG_DIR = process.env.SYNTHEO_VISION_BENCH_SVG_DIR;
const IMAGES = process.env.SYNTHEO_VISION_BENCH_IMAGES;
const RUNS = Number(process.env.SYNTHEO_VISION_BENCH_RUNS ?? "2");

// Même consigne que la synthèse (enhance-workflow.ts, IMAGE_CONTEXT_NOTE).
const IMAGE_CONTEXT_NOTE =
  "Attached note images are included as visual context, in order: [Image N] in the notes marks where image N appears. Use visible text, diagrams, screenshots, and other image content when it materially improves the summary. To show image N in the summary, write its [Image N] marker alone on its own line, with a blank line before and after, where the image belongs; it is replaced by the image. Never write an image link, an image path, or Markdown image syntax, and never write a marker number that is not in the notes.";

const NOTE = `# Point pilote régional

Tableau du lancement :

[Image 1]

Calendrier des sites :

[Image 2]

Volumes du support :

[Image 3]

À relire avant le prochain comité.`;

function svg(width: number, height: number, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="sans-serif"><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`;
}

/** Images fictives, chacune avec les faits qu'elle seule porte. */
const IMAGES_SPEC: { id: string; svg: string; facts: string[] }[] = [
  {
    id: "tableau",
    facts: ["42", "3 mars", "Morel"],
    svg: svg(
      640,
      300,
      `<rect x="10" y="10" width="620" height="280" rx="12" fill="#f4f6f4" stroke="#556" stroke-width="3"/>
<text x="40" y="70" font-size="34" fill="#1d4ed8">Pilote Lyon</text>
<text x="40" y="130" font-size="26" fill="#222">Budget : 42 k€</text>
<text x="40" y="180" font-size="26" fill="#222">Lancement : 3 mars</text>
<text x="40" y="230" font-size="26" fill="#b91c1c">Responsable : Inès Morel</text>`,
    ),
  },
  {
    id: "sites",
    facts: ["Nantes", "12 avril", "Rennes", "8 mai", "Brest", "5 juin"],
    svg: svg(
      560,
      220,
      `<g font-size="22" fill="#222">
<text x="20" y="40" font-weight="bold">Site</text><text x="200" y="40" font-weight="bold">Agents</text><text x="340" y="40" font-weight="bold">Ouverture</text>
<line x1="15" y1="55" x2="545" y2="55" stroke="#444" stroke-width="2"/>
<text x="20" y="95">Nantes</text><text x="200" y="95">12</text><text x="340" y="95">12 avril</text>
<text x="20" y="145">Rennes</text><text x="200" y="145">8</text><text x="340" y="145">8 mai</text>
<text x="20" y="195">Brest</text><text x="200" y="195">5</text><text x="340" y="195">5 juin</text></g>`,
    ),
  },
  {
    id: "support",
    facts: ["120", "95", "140"],
    svg: svg(
      520,
      320,
      `<text x="20" y="35" font-size="22" fill="#222">Tickets traités par trimestre</text>
<line x1="60" y1="280" x2="500" y2="280" stroke="#444" stroke-width="2"/>
<rect x="90" y="100" width="80" height="180" fill="#2563eb"/><text x="105" y="90" font-size="20">120</text><text x="110" y="305" font-size="18">T1</text>
<rect x="230" y="138" width="80" height="142" fill="#2563eb"/><text x="250" y="128" font-size="20">95</text><text x="250" y="305" font-size="18">T2</text>
<rect x="370" y="70" width="80" height="210" fill="#2563eb"/><text x="385" y="60" font-size="20">140</text><text x="390" y="305" font-size="18">T3</text>`,
    ),
  },
];

const ALL_FACTS = IMAGES_SPEC.flatMap((image) =>
  image.facts.map((fact) => ({ image: image.id, fact })),
);

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

describe.skipIf(!SVG_DIR)("images du banc vision en SVG", () => {
  it("écrit les images", () => {
    mkdirSync(SVG_DIR!, { recursive: true });
    for (const image of IMAGES_SPEC) {
      writeFileSync(join(SVG_DIR!, `${image.id}.svg`), image.svg);
    }
    expect(IMAGES_SPEC).toHaveLength(3);
  });
});

describe.skipIf(!OUT)("banc réel : la synthèse lit les images jointes", () => {
  it(
    "reprend les faits visibles seulement dans les images",
    async () => {
      const id = process.env.SYNTHEO_DESSIN_BENCH_MODEL;
      if (!id) throw new Error("SYNTHEO_DESSIN_BENCH_MODEL is required");
      const provider = createOpenAICompatible({
        name: "bench",
        baseURL: process.env.VLLM_BASE_URL!,
        apiKey: process.env.VLLM_API_KEY!,
      });
      const files = IMAGES_SPEC.map((image) => {
        const path = join(IMAGES!, `${image.id}.png`);
        if (!existsSync(path)) throw new Error(`missing image ${path}`);
        return readFileSync(path).toString("base64");
      });
      const instructions = `You write the summary of a meeting from the user's notes, in French, in Markdown. Keep every concrete fact: figures, dates, names. ${IMAGE_CONTEXT_NOTE}`;
      const prompt = `Meeting notes:\n${NOTE}`;
      const results: unknown[] = [];
      for (const withImages of [true, false]) {
        for (let run = 1; run <= RUNS; run++) {
          const start = performance.now();
          const { text, usage } = await generateText({
            model: provider.chatModel(id),
            instructions,
            ...(withImages
              ? {
                  messages: [
                    {
                      role: "user" as const,
                      content: [
                        { type: "text" as const, text: prompt },
                        ...files.map((data) => ({
                          type: "file" as const,
                          data,
                          mediaType: "image/png",
                        })),
                      ],
                    },
                  ],
                }
              : { prompt }),
            temperature: 0.2,
            maxOutputTokens: 2000,
          });
          const folded = fold(text);
          const found = ALL_FACTS.filter(({ fact }) =>
            folded.includes(fold(fact)),
          );
          results.push({
            model: id,
            withImages,
            run,
            ms: Math.round(performance.now() - start),
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            factsFound: found.length,
            factsTotal: ALL_FACTS.length,
            missing: ALL_FACTS.filter((f) => !found.includes(f)).map(
              (f) => `${f.image}: ${f.fact}`,
            ),
            markers: (text.match(/\[Image \d+\]/g) ?? []).length,
            text,
          });
          writeFileSync(OUT!, JSON.stringify(results, null, 2));
        }
      }
      expect(results).toHaveLength(RUNS * 2);
    },
    30 * 60 * 1000,
  );
});
