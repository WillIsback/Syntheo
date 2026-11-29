import { describe, expect, it } from "vitest";

import { markdownToOrg, markdownToText } from "./export-utils";
import { replaceMarkdownLinks } from "./markdown-images";

// Règles du lot, avant leur réécriture en balayage linéaire (issue 807).
const LINK = /\[([^\]]+)\]\(([^)]+)\)/g;

function lotText(content: string): string {
  return content
    .replace(/^#{1,6}\s+/gm, "")
    .replace(LINK, "$1 ($2)")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/_(.*?)_/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function lotOrg(content: string): string {
  return content
    .replace(/^(#{1,6})\s+/gm, (_match, hashes: string) => {
      return `${"*".repeat(hashes.length)} `;
    })
    .replace(LINK, "[[$2][$1]]")
    .replace(/\*\*(.*?)\*\*/g, "*$1*")
    .replace(/__(.*?)__/g, "*$1*")
    .replace(/`([^`]+)`/g, "~$1~")
    .trim();
}

// Générateur pseudo-aléatoire déterministe (mulberry32).
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function strings(alphabet: string[], count: number, seed: number): string[] {
  const next = random(seed);
  return Array.from({ length: count }, () => {
    const length = Math.floor(next() * 40);
    let text = "";
    for (let index = 0; index < length; index++) {
      text += alphabet[Math.floor(next() * alphabet.length)];
    }
    return text;
  });
}

// Caractères des règles de titres, liens, puces, numéros et emphase, sans
// barre oblique (le .txt retire les échappements hors code) ni image.
const RULE_ALPHABET = [
  ..."[]()-*+12. \t\n#_`a!~>|",
  "- ",
  "1. ",
  "\n\n",
  "[a](b)",
  "```\n",
];

describe("markdownToText et markdownToOrg : règles réécrites", () => {
  it("lit liens, puces et numéros comme les règles du lot", () => {
    const inputs = strings(RULE_ALPHABET, 20_000, 807).filter(
      (text) => !text.includes("!["),
    );
    const text = inputs.filter(
      (input) => markdownToText(input) !== lotText(input),
    );
    const org = inputs.filter(
      (input) => markdownToOrg(input) !== lotOrg(input),
    );

    expect(inputs.length).toBeGreaterThan(15_000);
    expect(text).toEqual([]);
    expect(org).toEqual([]);
  });

  it("remplace les liens comme l'expression du lot", () => {
    const inputs = strings([..."[]()!\\ a\n"], 20_000, 4);
    const render = (label: string, destination: string) =>
      `<${label}|${destination}>`;
    const differences = inputs.filter(
      (input) =>
        replaceMarkdownLinks(input, render) !==
        input.replace(LINK, (_match, label: string, destination: string) =>
          render(label, destination),
        ),
    );

    expect(differences).toEqual([]);
  });
});
