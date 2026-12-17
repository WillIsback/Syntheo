import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { MarkdownPreview } from "./shared";

// Issue 979 : la carte du chat « Modifier la synthèse » montre le même texte
// que la relecture (issue 864). Le HTML écrit dans la proposition y apparaît
// comme du texte, au lieu d'être caché (commentaire) ou de manger la suite ;
// titres et listes restent rendus.

afterEach(() => {
  cleanup();
});

function preview(markdown: string) {
  const { container } = render(<MarkdownPreview>{markdown}</MarkdownPreview>);
  return container;
}

describe("MarkdownPreview, HTML écrit dans la proposition", () => {
  it("montre les commentaires en texte et rend la suite en Markdown", () => {
    const container = preview(
      [
        "## Décisions",
        "",
        "<!-- note -->",
        "",
        "<!-- x --!> reste visible",
        "",
        "- premier point",
        "- second point",
        "",
        "## Suite",
      ].join("\n"),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("<!-- note -->");
    expect(text).toContain("<!-- x --!> reste visible");
    expect(text).not.toContain("## Suite");
    expect(text).not.toContain("- premier point");
    expect(
      Array.from(container.querySelectorAll("h2"), (h) => h.textContent),
    ).toEqual(["Décisions", "Suite"]);
    expect(
      Array.from(container.querySelectorAll("li"), (li) => li.textContent),
    ).toEqual(["premier point", "second point"]);
  });

  it("montre une balise de bloc en texte", () => {
    const text = preview("Avant\n\n<div>bloc</div>\n\nAprès").textContent;
    expect(text).toContain("<div>bloc</div>");
    expect(text).toContain("Après");
  });

  it("laisse le code tel quel", () => {
    const container = preview("```\n<!-- dans le code -->\n```");
    expect(container.textContent).toContain("<!-- dans le code -->");
    expect(container.textContent).not.toContain("\\<");
  });
});
