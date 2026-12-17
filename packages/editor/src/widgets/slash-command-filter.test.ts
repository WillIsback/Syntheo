import { describe, expect, it } from "vitest";

import {
  filterSlashCommands,
  type SlashCommandEntry,
} from "./slash-command-filter";

const entries: SlashCommandEntry[] = [
  {
    id: "drawing",
    label: "Dessin",
    keywords: ["draw", "dessin", "croquis", "schéma"],
  },
  { id: "paragraph", label: "Texte", keywords: ["text", "paragraph"] },
  { id: "heading1", label: "Titre 1", keywords: ["heading", "h1"] },
];

const ids = (query: string) =>
  filterSlashCommands(query, entries).map((e) => e.id);

describe("filterSlashCommands", () => {
  it("garde tout sans requête", () => {
    expect(ids("")).toEqual(["drawing", "paragraph", "heading1"]);
  });

  it("trouve le dessin par « draw », « des », « dessin », « croquis » et « schéma »", () => {
    for (const query of ["draw", "des", "dessin", "croquis", "schéma"]) {
      expect(ids(query)).toContain("drawing");
    }
  });

  it("ignore la casse et les accents", () => {
    expect(ids("SCHEMA")).toEqual(["drawing"]);
    expect(ids("Schéma")).toEqual(["drawing"]);
  });

  it("cherche aussi dans le libellé traduit", () => {
    expect(ids("titre")).toEqual(["heading1"]);
  });
});
