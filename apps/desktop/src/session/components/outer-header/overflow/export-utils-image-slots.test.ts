import { describe, expect, it } from "vitest";

import {
  ExportImageSlots,
  IMAGE_SLOT_CLOSE,
  IMAGE_SLOT_OPEN,
  markdownToExportMarkdown,
  markdownToOrg,
} from "./export-utils";

const slot = (index: number) => `${IMAGE_SLOT_OPEN}${index}${IMAGE_SLOT_CLOSE}`;

// Issue 832 : à l'export .md ou .org, une image jointe devient un repère que
// le plugin remplace par un lien vers le fichier écrit à côté, ou par le
// rendu actuel (`fallback`) si la pièce jointe est illisible.
describe("export .md : repères d'images jointes", () => {
  it("remplace l'image jointe par un repère, avec son identifiant décodé", () => {
    const slots = new ExportImageSlots();
    const out = markdownToExportMarkdown(
      "Avant\n\n![Plan \\[v2\\]](attachment://plan%201.png)\n\nAprès",
      slots,
    );
    expect(out).toBe(`Avant\n\n${slot(0)}\n\nAprès`);
    expect(slots.slots).toEqual([
      { attachmentId: "plan 1.png", fallback: "Plan \\[v2\\]" },
    ]);
  });

  it("garde une image jointe sans texte alternatif seule sur sa ligne", () => {
    const slots = new ExportImageSlots();
    const out = markdownToExportMarkdown(
      "![](attachment://a.png)\n\nTexte",
      slots,
    );
    expect(out).toBe(`${slot(0)}\n\nTexte`);
    expect(slots.slots[0]).toEqual({ attachmentId: "a.png", fallback: "" });
  });

  it("laisse les images distantes, le code et le rendu sans repères inchangés", () => {
    const md =
      "![web](https://exemple.test/a.png)\n\n```\n![c](attachment://code.png)\n```";
    const slots = new ExportImageSlots();
    expect(markdownToExportMarkdown(md, slots)).toBe(md);
    expect(slots.slots).toEqual([]);
    expect(markdownToExportMarkdown("![a](attachment://a.png)")).toBe("a");
  });

  it("retire les caractères des repères écrits dans le texte", () => {
    const slots = new ExportImageSlots();
    expect(
      markdownToExportMarkdown(
        `x${IMAGE_SLOT_OPEN}0${IMAGE_SLOT_CLOSE}y`,
        slots,
      ),
    ).toBe("x0y");
  });
});

describe("export .org : repères d'images jointes", () => {
  it("remplace l'image jointe par un repère, avec le rendu Org en secours", () => {
    const slots = new ExportImageSlots();
    const out = markdownToOrg(
      "# Plan\n\n![Plan \\[v2\\]](attachment://plan.png)",
      slots,
    );
    expect(out).toBe(`* Plan\n\n${slot(0)}`);
    expect(slots.slots).toEqual([
      { attachmentId: "plan.png", fallback: "Plan (v2)" },
    ]);
  });

  it("garde le texte alternatif seul pour une image jointe dans un lien", () => {
    const slots = new ExportImageSlots();
    const out = markdownToOrg(
      "[![a](attachment://a.png)](https://exemple.test)",
      slots,
    );
    expect(out).toBe("[[https://exemple.test][a]]");
  });
});
