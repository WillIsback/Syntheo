use markdown::mdast;
use serde_json::{Value, json};

pub fn md_to_tiptap_json(md: &str) -> Result<Value, String> {
    let mdast = markdown::to_mdast(md, &markdown::ParseOptions::gfm())
        .map_err(|e| format!("Failed to parse markdown: {}", e))?;
    Ok(mdast_to_tiptap(&mdast))
}

fn mdast_to_tiptap(node: &mdast::Node) -> Value {
    match node {
        mdast::Node::Root(root) => {
            let content: Vec<Value> = root
                .children
                .iter()
                .filter_map(convert_block_node)
                .collect();
            json!({
                "type": "doc",
                "content": content
            })
        }
        _ => json!({
            "type": "doc",
            "content": []
        }),
    }
}

fn convert_block_node(node: &mdast::Node) -> Option<Value> {
    match node {
        mdast::Node::Paragraph(p) => Some(convert_paragraph(p)),
        mdast::Node::Heading(h) => Some(convert_heading(h)),
        mdast::Node::List(l) => Some(convert_list(l)),
        mdast::Node::Code(c) => Some(convert_code_block(c)),
        mdast::Node::Blockquote(b) => Some(convert_blockquote(b)),
        mdast::Node::ThematicBreak(_) => Some(json!({ "type": "horizontalRule" })),
        mdast::Node::Image(img) => Some(convert_image(img)),
        mdast::Node::Html(h) => convert_html_mention(&h.value),
        _ => None,
    }
}

fn convert_paragraph(p: &mdast::Paragraph) -> Value {
    let content = convert_inline_nodes(&p.children);
    if content.is_empty() {
        json!({ "type": "paragraph" })
    } else {
        json!({
            "type": "paragraph",
            "content": content
        })
    }
}

fn convert_heading(h: &mdast::Heading) -> Value {
    let content = convert_inline_nodes(&h.children);
    let mut result = json!({
        "type": "heading",
        "attrs": { "level": h.depth }
    });
    if !content.is_empty() {
        result["content"] = json!(content);
    }
    result
}

fn convert_list(l: &mdast::List) -> Value {
    let has_checked = l
        .children
        .iter()
        .any(|child| matches!(child, mdast::Node::ListItem(item) if item.checked.is_some()));

    if has_checked {
        let content: Vec<Value> = l
            .children
            .iter()
            .filter_map(|child| {
                if let mdast::Node::ListItem(item) = child {
                    Some(convert_task_item(item))
                } else {
                    None
                }
            })
            .collect();
        json!({
            "type": "taskList",
            "content": content
        })
    } else if l.ordered {
        let content: Vec<Value> = l
            .children
            .iter()
            .filter_map(|child| {
                if let mdast::Node::ListItem(item) = child {
                    Some(convert_list_item(item))
                } else {
                    None
                }
            })
            .collect();
        let mut result = json!({
            "type": "orderedList",
            "content": content
        });
        if let Some(start) = l.start {
            result["attrs"] = json!({ "start": start });
        }
        result
    } else {
        let content: Vec<Value> = l
            .children
            .iter()
            .filter_map(|child| {
                if let mdast::Node::ListItem(item) = child {
                    Some(convert_list_item(item))
                } else {
                    None
                }
            })
            .collect();
        json!({
            "type": "bulletList",
            "content": content
        })
    }
}

fn ensure_starts_with_paragraph(content: Vec<Value>) -> Vec<Value> {
    if content.is_empty() {
        return vec![json!({ "type": "paragraph" })];
    }

    let first_is_paragraph = content
        .first()
        .and_then(|v| v.get("type"))
        .and_then(|t| t.as_str())
        .map(|t| t == "paragraph")
        .unwrap_or(false);

    if first_is_paragraph {
        content
    } else {
        let mut result = vec![json!({ "type": "paragraph" })];
        result.extend(content);
        result
    }
}

fn convert_list_item(item: &mdast::ListItem) -> Value {
    let content: Vec<Value> = item
        .children
        .iter()
        .filter_map(convert_block_node)
        .collect();

    let content = ensure_starts_with_paragraph(content);

    json!({
        "type": "listItem",
        "content": content
    })
}

fn convert_task_item(item: &mdast::ListItem) -> Value {
    let content: Vec<Value> = item
        .children
        .iter()
        .filter_map(convert_block_node)
        .collect();

    let content = ensure_starts_with_paragraph(content);

    json!({
        "type": "taskItem",
        "attrs": { "checked": item.checked.unwrap_or(false) },
        "content": content
    })
}

fn convert_code_block(c: &mdast::Code) -> Value {
    let mut result = json!({
        "type": "codeBlock"
    });
    if let Some(lang) = &c.lang {
        result["attrs"] = json!({ "language": lang });
    }
    if !c.value.is_empty() {
        result["content"] = json!([{ "type": "text", "text": c.value }]);
    }
    result
}

fn convert_blockquote(b: &mdast::Blockquote) -> Value {
    let content: Vec<Value> = b.children.iter().filter_map(convert_block_node).collect();
    json!({
        "type": "blockquote",
        "content": content
    })
}

fn convert_image(img: &mdast::Image) -> Value {
    let mut attrs = json!({ "src": img.url });
    if !img.alt.is_empty() {
        attrs["alt"] = json!(img.alt);
    }
    if let Some(title) = &img.title {
        attrs["title"] = json!(title);
    }
    json!({
        "type": "image",
        "attrs": attrs
    })
}

fn convert_inline_nodes(nodes: &[mdast::Node]) -> Vec<Value> {
    nodes.iter().flat_map(convert_inline_node).collect()
}

fn convert_inline_node(node: &mdast::Node) -> Vec<Value> {
    match node {
        mdast::Node::Strong(_)
        | mdast::Node::Emphasis(_)
        | mdast::Node::InlineCode(_)
        | mdast::Node::Link(_)
        | mdast::Node::Delete(_) => marked_runs(node)
            .into_iter()
            .map(|(text, marks)| text_node(text, sanitize_marks(marks)))
            .collect(),
        mdast::Node::Text(t) => vec![json!({ "type": "text", "text": t.value })],
        mdast::Node::Break(_) => vec![json!({ "type": "hardBreak" })],
        mdast::Node::Image(img) => vec![convert_image(img)],
        mdast::Node::Html(h) => convert_html_mention(&h.value).into_iter().collect(),
        _ => Vec::new(),
    }
}

fn text_node(text: String, marks: Vec<Value>) -> Value {
    json!({
        "type": "text",
        "text": text,
        "marks": marks
    })
}

/// Découpe un passage marqué en morceaux de texte, chacun avec ses propres
/// marques (issue 830) : dans « **voir [doc](u) maintenant** », seul « doc »
/// porte le lien. L'ancien code fusionnait tous les enfants en un seul nœud :
/// une marque intérieure (gras, italique, barré, code) s'étendait à tout le
/// passage (« [voir **gras** ici](u) » mettait tout le lien en gras) et un
/// lien intérieur disparaissait (« **voir [doc](u)** » perdait le lien). Les
/// marques vont de la plus intérieure à la plus extérieure. Les nœuds non
/// textuels d'un passage marqué (image, saut de ligne) restent ignorés, comme
/// avant.
fn marked_runs(node: &mdast::Node) -> Vec<(String, Vec<Value>)> {
    let (children, mark) = match node {
        mdast::Node::Text(t) => return text_run(&t.value, Vec::new()),
        mdast::Node::InlineCode(c) => return text_run(&c.value, vec![json!({ "type": "code" })]),
        mdast::Node::Strong(s) => (&s.children, json!({ "type": "bold" })),
        mdast::Node::Emphasis(e) => (&e.children, json!({ "type": "italic" })),
        mdast::Node::Delete(d) => (&d.children, json!({ "type": "strike" })),
        mdast::Node::Link(l) => (&l.children, link_mark(l)),
        _ => return Vec::new(),
    };
    let mut runs: Vec<(String, Vec<Value>)> = children.iter().flat_map(marked_runs).collect();
    for (_, marks) in runs.iter_mut() {
        // Une marque déjà portée par l'intérieur n'est pas répétée : un lien
        // dans un lien ou un gras dans un gras garde une seule marque.
        if !marks.iter().any(|m| m["type"] == mark["type"]) {
            marks.push(mark.clone());
        }
    }
    runs
}

fn text_run(text: &str, marks: Vec<Value>) -> Vec<(String, Vec<Value>)> {
    // ProseMirror refuse un nœud texte vide.
    if text.is_empty() {
        Vec::new()
    } else {
        vec![(text.to_string(), marks)]
    }
}

/// The `code` mark has `excludes: "_"` in TipTap, meaning it excludes all other marks.
/// When `code` is present, strip all other marks to match ProseMirror's schema rules.
fn sanitize_marks(marks: Vec<Value>) -> Vec<Value> {
    let has_code = marks
        .iter()
        .any(|m| m.get("type").and_then(|t| t.as_str()) == Some("code"));

    if has_code {
        vec![json!({ "type": "code" })]
    } else {
        marks
    }
}

fn link_mark(l: &mdast::Link) -> Value {
    let mut link_attrs = json!({ "href": l.url });
    if let Some(title) = &l.title {
        link_attrs["title"] = json!(title);
    }
    json!({ "type": "link", "attrs": link_attrs })
}

fn convert_html_mention(html: &str) -> Option<Value> {
    let trimmed = html.trim();
    if !trimmed.starts_with("<mention ") {
        return None;
    }

    let id = extract_attr(trimmed, "data-id");
    let typ = extract_attr(trimmed, "data-type");
    let label = extract_attr(trimmed, "data-label");

    Some(json!({
        "type": "mention-@",
        "attrs": { "id": id, "type": typ, "label": label }
    }))
}

fn extract_attr(html: &str, attr_name: &str) -> String {
    let pattern = format!("{}=\"", attr_name);
    let Some(start) = html.find(&pattern) else {
        return String::new();
    };
    let value_start = start + pattern.len();
    let rest = &html[value_start..];
    let end = rest.find('"').unwrap_or(rest.len());
    rest[..end].to_string()
}
