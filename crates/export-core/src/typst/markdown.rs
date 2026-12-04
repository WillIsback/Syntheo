use pulldown_cmark::{Alignment, CodeBlockKind, Event, HeadingLevel, Parser, Tag, TagEnd};

use super::utils::{escape_typst_literal, escape_typst_string};
use crate::images::{attachment_id_from_image_src, markdown_options};

// Largeur de l'image dans l'éditeur, en pour cent du texte : mêmes bornes et
// même défaut que packages/editor/src/image-markdown.ts.
const DEFAULT_EDITOR_WIDTH: u32 = 80;
const MIN_EDITOR_WIDTH: u32 = 15;
const MAX_EDITOR_WIDTH: u32 = 100;

fn editor_width(title: &str) -> u32 {
    let Some(rest) = title.strip_prefix("char-editor-width=") else {
        return DEFAULT_EDITOR_WIDTH;
    };
    let digits = rest.split('|').next().unwrap_or_default();
    if digits.is_empty() || digits.len() > 3 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return DEFAULT_EDITOR_WIDTH;
    }
    digits
        .parse::<u32>()
        .map(|width| width.clamp(MIN_EDITOR_WIDTH, MAX_EDITOR_WIDTH))
        .unwrap_or(DEFAULT_EDITOR_WIDTH)
}

// Image jointe en cours : son texte alternatif est recueilli jusqu'à la fin
// de la balise, puis passé en argument à l'aide `syntheo-image`.
struct PendingImage {
    path: String,
    width: u32,
    alt: String,
    depth: usize,
}

fn heading_level_to_equals(level: HeadingLevel) -> &'static str {
    match level {
        HeadingLevel::H1 => "=",
        HeadingLevel::H2 => "==",
        HeadingLevel::H3 => "===",
        HeadingLevel::H4 => "====",
        HeadingLevel::H5 => "=====",
        HeadingLevel::H6 => "======",
    }
}

fn alignment_to_typst(alignment: Alignment) -> &'static str {
    match alignment {
        Alignment::Center => "center",
        Alignment::Right => "right",
        Alignment::Left | Alignment::None => "left",
    }
}

#[cfg(test)]
pub fn markdown_to_typst(md: &str) -> String {
    markdown_to_typst_with(md, &|_| None)
}

// `resolve` rend le nom virtuel d'une image jointe (identifiant décodé), ou
// `None` : l'image reste alors son texte alternatif. Il n'est consulté que
// pour une adresse `attachment://` (issue 807).
pub fn markdown_to_typst_with(md: &str, resolve: &dyn Fn(&str) -> Option<String>) -> String {
    let parser = Parser::new_ext(md, markdown_options());
    let mut result = String::new();
    let mut list_stack: Vec<Option<u64>> = Vec::new();
    let mut table_alignments: Vec<Alignment> = Vec::new();
    let mut table_column: usize = 0;
    let mut in_table_header = false;
    let mut in_code_block = false;
    let mut code_block_close = String::from("\", block: true)");
    let mut pending_image: Option<PendingImage> = None;

    for event in parser {
        if let Some(image) = pending_image.as_mut() {
            match event {
                Event::Start(Tag::Image { .. }) => image.depth += 1,
                Event::End(TagEnd::Image) if image.depth > 0 => image.depth -= 1,
                Event::End(TagEnd::Image) => {
                    // Le `;` clôt l'appel : un `(` ou un `[` qui suit reste du texte.
                    result.push_str(&format!(
                        "#syntheo-image(\"{}\", {}%, \"{}\");",
                        escape_typst_literal(&image.path),
                        image.width,
                        escape_typst_literal(image.alt.trim()),
                    ));
                    pending_image = None;
                }
                Event::Text(text) | Event::Code(text) => image.alt.push_str(&text),
                Event::SoftBreak | Event::HardBreak => image.alt.push(' '),
                _ => {}
            }
            continue;
        }
        match event {
            Event::Start(Tag::Image {
                dest_url, title, ..
            }) => {
                if let Some(path) = attachment_id_from_image_src(&dest_url)
                    .as_deref()
                    .and_then(resolve)
                {
                    pending_image = Some(PendingImage {
                        path,
                        width: editor_width(&title),
                        alt: String::new(),
                        depth: 0,
                    });
                }
            }
            Event::Start(Tag::Heading { level, .. }) => {
                result.push_str(heading_level_to_equals(level));
                result.push(' ');
            }
            Event::End(TagEnd::Heading(_)) => {
                result.push_str("\n\n");
            }
            Event::Start(Tag::Paragraph) => {}
            Event::End(TagEnd::Paragraph) => {
                result.push_str("\n\n");
            }
            Event::Start(Tag::Strong) => result.push('*'),
            Event::End(TagEnd::Strong) => result.push('*'),
            Event::Start(Tag::Emphasis) => result.push('_'),
            Event::End(TagEnd::Emphasis) => result.push('_'),
            Event::Start(Tag::Strikethrough) => result.push_str("#strike["),
            Event::End(TagEnd::Strikethrough) => result.push(']'),
            Event::Start(Tag::Link { dest_url, .. }) => {
                result.push_str("#link(\"");
                result.push_str(&escape_typst_literal(&dest_url));
                result.push_str("\")[");
            }
            Event::End(TagEnd::Link) => result.push(']'),
            Event::Start(Tag::List(start_num)) => {
                list_stack.push(start_num);
            }
            Event::End(TagEnd::List(_)) => {
                list_stack.pop();
                if list_stack.is_empty() {
                    result.push('\n');
                }
            }
            Event::Start(Tag::Item) => {
                let indent = "  ".repeat(list_stack.len().saturating_sub(1));
                if let Some(Some(num)) = list_stack.last_mut() {
                    result.push_str(&format!("{}{}. ", indent, num));
                    *num += 1;
                } else {
                    result.push_str(&format!("{}- ", indent));
                }
            }
            Event::End(TagEnd::Item) => {
                result.push('\n');
            }
            Event::TaskListMarker(checked) => {
                // Noms du module `sym` de Typst 0.14 : `ballot` et `ballot.check`.
                result.push_str(if checked {
                    "#sym.ballot.check "
                } else {
                    "#sym.ballot "
                });
            }
            Event::Start(Tag::BlockQuote(_)) => {
                result.push_str("#quote(block: true)[\n");
            }
            Event::End(TagEnd::BlockQuote(_)) => {
                result.push_str("]\n\n");
            }
            Event::Code(text) => {
                result.push_str("#raw(\"");
                result.push_str(&escape_typst_literal(&text));
                result.push_str("\")");
            }
            Event::Start(Tag::CodeBlock(kind)) => {
                in_code_block = true;
                code_block_close = match kind {
                    CodeBlockKind::Fenced(lang) => match lang.split_whitespace().next() {
                        Some(lang) if !lang.is_empty() => {
                            format!("\", lang: \"{}\", block: true)", escape_typst_literal(lang))
                        }
                        _ => "\", block: true)".to_string(),
                    },
                    _ => "\", block: true)".to_string(),
                };
                result.push_str("\n#raw(\"");
            }
            Event::End(TagEnd::CodeBlock) => {
                in_code_block = false;
                result.push_str(&code_block_close);
                result.push_str("\n\n");
            }
            Event::Start(Tag::Table(alignments)) => {
                table_alignments = alignments;
                table_column = 0;
                let aligns = table_alignments
                    .iter()
                    .map(|a| format!("{},", alignment_to_typst(*a)))
                    .collect::<Vec<_>>()
                    .join(" ");
                result.push_str(&format!(
                    "\n#table(\n  columns: {},\n  align: (col, row) => ({}).at(col),\n  inset: (x: 8pt, y: 5.5pt),\n  stroke: none,\n",
                    table_alignments.len(),
                    aligns
                ));
            }
            Event::End(TagEnd::Table) => {
                result.push_str("  table.hline(stroke: 0.5pt + hairline),\n)\n\n");
                table_alignments.clear();
            }
            Event::Start(Tag::TableHead) => {
                in_table_header = true;
                table_column = 0;
                result.push_str("  table.header(\n");
            }
            Event::End(TagEnd::TableHead) => {
                in_table_header = false;
                result.push_str("  ),\n  table.hline(stroke: 0.5pt + hairline),\n");
            }
            Event::Start(Tag::TableRow) => {
                table_column = 0;
            }
            Event::End(TagEnd::TableRow) => {}
            Event::Start(Tag::TableCell) => {
                let align = table_alignments
                    .get(table_column)
                    .map(|a| alignment_to_typst(*a))
                    .unwrap_or("left");
                table_column += 1;
                if in_table_header {
                    result.push_str(&format!(
                        "    table.cell(fill: surface, align: {})[*",
                        align
                    ));
                } else {
                    result.push_str(&format!("  table.cell(align: {})[", align));
                }
            }
            Event::End(TagEnd::TableCell) => {
                if in_table_header {
                    result.push_str("*],\n");
                } else {
                    result.push_str("],\n");
                }
            }
            Event::Text(text) => {
                if in_code_block {
                    result.push_str(&escape_typst_literal(&text));
                } else {
                    result.push_str(&escape_typst_string(&text));
                }
            }
            Event::SoftBreak => result.push('\n'),
            Event::HardBreak => result.push_str("\\\n"),
            Event::Rule => {
                result.push_str("\n#line(length: 100%, stroke: 0.5pt + hairline)\n\n");
            }
            _ => {}
        }
    }

    result.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::{markdown_to_typst, markdown_to_typst_with};

    fn resolve(id: &str) -> Option<String> {
        match id {
            "capture 1.png" => Some("syntheo-image-1.png".to_string()),
            "photo.png" => Some("syntheo-image-2.jpg".to_string()),
            _ => None,
        }
    }

    // Image jointe résolue : appel de l'aide du préambule, texte alternatif
    // en argument et pas en double dans le texte.
    #[test]
    fn attachment_image_is_embedded() {
        let out = markdown_to_typst_with(
            "Avant ![Le schéma](attachment://capture%201.png \"char-editor-width=40\") après",
            &resolve,
        );
        assert!(
            out.contains("#syntheo-image(\"syntheo-image-1.png\", 40%, \"Le schéma\");"),
            "{out}"
        );
        assert_eq!(out.matches("Le schéma").count(), 1, "{out}");
        assert!(!out.contains("char-editor-width"), "{out}");
    }

    #[test]
    fn editor_width_is_clamped_and_defaults_to_80() {
        let out = |title: &str| {
            markdown_to_typst_with(
                &format!("![a](attachment://capture%201.png{title})"),
                &resolve,
            )
        };
        assert!(out("").contains(", 80%, "), "{}", out(""));
        assert!(out(" \"char-editor-width=5\"").contains(", 15%, "));
        assert!(out(" \"char-editor-width=999\"").contains(", 100%, "));
        assert!(out(" \"char-editor-width=55|Légende\"").contains(", 55%, "));
        assert!(out(" \"Légende\"").contains(", 80%, "));
    }

    // Pièce absente (supprimée, illisible, écartée) : texte alternatif seul.
    #[test]
    fn unresolved_attachment_keeps_alt_text() {
        let out =
            markdown_to_typst_with("![Ancienne capture](attachment://supprimee.png)", &resolve);
        assert!(out.contains("Ancienne capture"), "{out}");
        assert!(!out.contains("#syntheo-image"), "{out}");
    }

    // Jamais d'adresse distante, `file:` ou `data:` dans le PDF, même si le
    // résolveur répondait.
    #[test]
    fn other_sources_are_never_embedded() {
        let any = |_: &str| Some("syntheo-image-1.png".to_string());
        for md in [
            "![a](https://exemple.test/a.png)",
            "![a](file:///tmp/a.png)",
            "![a](data:image/png;base64,AAAA)",
            "![a](a.png)",
            "![a](attachment://..%2Fa.png)",
        ] {
            let out = markdown_to_typst_with(md, &any);
            assert!(!out.contains("#syntheo-image"), "{md} -> {out}");
            assert!(out.contains('a'), "{md} -> {out}");
        }
    }

    #[test]
    fn alt_text_is_a_safe_literal() {
        let out = markdown_to_typst_with(
            "![Dit \\\"oui\\\" #1 *gras*](attachment://capture%201.png)",
            &resolve,
        );
        assert!(
            out.contains(
                "#syntheo-image(\"syntheo-image-1.png\", 80%, \"Dit \\\"oui\\\" \\u{23}1 gras\");"
            ),
            "{out}"
        );
    }

    // Image dans une liste, une citation, une cellule : elle reste dans son
    // bloc, sur la même ligne que la puce.
    #[test]
    fn image_stays_in_its_block() {
        let list =
            markdown_to_typst_with("- ![a](attachment://capture%201.png)\n- suite", &resolve);
        assert!(list.starts_with("- #syntheo-image("), "{list}");
        assert!(list.contains("\n- suite"), "{list}");

        let quote = markdown_to_typst_with("> ![a](attachment://capture%201.png)", &resolve);
        assert!(
            quote.contains("#quote(block: true)[\n#syntheo-image("),
            "{quote}"
        );

        let table = markdown_to_typst_with(
            "| Image |\n| --- |\n| ![a](attachment://photo.png) |",
            &resolve,
        );
        assert!(
            table.contains("table.cell(align: left)[#syntheo-image(\"syntheo-image-2.jpg\""),
            "{table}"
        );
    }

    #[test]
    fn single_column_table_uses_array() {
        let out = markdown_to_typst("| Status |\n| --- |\n| Done |");
        assert!(out.contains("(left,).at(col)"), "{out}");
    }

    #[test]
    fn image_alt_text_is_kept() {
        let out = markdown_to_typst("See ![the diagram](https://x/img.png \"t\") now");
        assert!(out.contains("the diagram"), "{out}");
    }

    #[test]
    fn hash_in_link_url_is_escaped() {
        let out = markdown_to_typst("[t](https://x/p#frag)");
        assert!(out.contains("\\u{23}frag"), "{out}");
    }

    #[test]
    fn fence_metadata_uses_first_token() {
        let out = markdown_to_typst("```rust title=main.rs\nfn main() {}\n```");
        assert!(out.contains("lang: \"rust\""), "{out}");
    }

    // issue 835 : Typst 0.14 nomme le symbole coché `sym.ballot.check` ;
    // `sym.ballot-check` n'existe pas et faisait échouer la compilation.
    #[test]
    fn task_markers_use_typst_symbols() {
        let out = markdown_to_typst("- [x] fait\n- [ ] à faire");
        assert!(out.contains("- #sym.ballot.check fait"), "{out}");
        assert!(out.contains("- #sym.ballot à faire"), "{out}");
        assert!(!out.contains("ballot-check"), "{out}");
    }
}
