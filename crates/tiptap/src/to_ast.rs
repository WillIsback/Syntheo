use markdown::mdast;

pub fn tiptap_json_to_mdast(json: &serde_json::Value) -> mdast::Node {
    let children = convert_content(json);
    mdast::Node::Root(mdast::Root {
        children,
        position: None,
    })
}

fn convert_content(json: &serde_json::Value) -> Vec<mdast::Node> {
    let Some(content) = json.get("content").and_then(|c| c.as_array()) else {
        return vec![];
    };

    content
        .iter()
        .filter_map(convert_node)
        .map(wrap_block_image)
        .collect()
}

/// Image de niveau bloc (enfant direct d'un document, d'un élément de liste ou
/// d'une citation ; issue 800) : posée seule dans un paragraphe. Côté
/// TypeScript, `wrapBlockImages` ne le fait que pour les enfants directs du
/// document. Laissée nue, elle rendait phrastique tout
/// le conteneur et `container_phrasing` collait ses voisins sur une seule ligne
/// (« Avant![alt](src)Après »).
fn wrap_block_image(node: mdast::Node) -> mdast::Node {
    match node {
        mdast::Node::Image(_) => mdast::Node::Paragraph(mdast::Paragraph {
            children: vec![node],
            position: None,
        }),
        other => other,
    }
}

fn convert_node(node: &serde_json::Value) -> Option<mdast::Node> {
    let node_type = node.get("type")?.as_str()?;

    match node_type {
        "paragraph" => Some(convert_paragraph(node)),
        "heading" => Some(convert_heading(node)),
        "bulletList" => Some(convert_bullet_list(node)),
        "orderedList" => Some(convert_ordered_list(node)),
        "taskList" => Some(convert_task_list(node)),
        "listItem" => Some(convert_list_item(node, None)),
        "taskItem" => Some(convert_task_item(node)),
        "codeBlock" => Some(convert_code_block(node)),
        "blockquote" => Some(convert_blockquote(node)),
        "horizontalRule" => Some(convert_horizontal_rule()),
        "hardBreak" => Some(convert_hard_break()),
        "image" => Some(convert_image(node)),
        "text" => convert_text(node),
        t if t.starts_with("mention-") => Some(convert_mention(node)),
        _ => None,
    }
}

fn convert_paragraph(node: &serde_json::Value) -> mdast::Node {
    let children = convert_inline_content(node);
    mdast::Node::Paragraph(mdast::Paragraph {
        children,
        position: None,
    })
}

fn convert_heading(node: &serde_json::Value) -> mdast::Node {
    let depth = node
        .get("attrs")
        .and_then(|a| a.get("level"))
        .and_then(|l| l.as_u64())
        .unwrap_or(1) as u8;

    let children = convert_inline_content(node);
    mdast::Node::Heading(mdast::Heading {
        depth,
        children,
        position: None,
    })
}

fn convert_bullet_list(node: &serde_json::Value) -> mdast::Node {
    let children = convert_list_items(node);
    mdast::Node::List(mdast::List {
        ordered: false,
        start: None,
        spread: false,
        children,
        position: None,
    })
}

fn convert_ordered_list(node: &serde_json::Value) -> mdast::Node {
    let start = node
        .get("attrs")
        .and_then(|a| a.get("start"))
        .and_then(|s| s.as_u64())
        .map(|s| s as u32);

    let children = convert_list_items(node);
    mdast::Node::List(mdast::List {
        ordered: true,
        start,
        spread: false,
        children,
        position: None,
    })
}

fn convert_list_items(node: &serde_json::Value) -> Vec<mdast::Node> {
    let Some(content) = node.get("content").and_then(|c| c.as_array()) else {
        return vec![];
    };

    content
        .iter()
        .filter_map(|item| {
            let item_type = item.get("type")?.as_str()?;
            if item_type == "listItem" {
                Some(convert_list_item(item, None))
            } else {
                None
            }
        })
        .collect()
}

fn convert_task_list(node: &serde_json::Value) -> mdast::Node {
    let children = convert_task_items(node);
    mdast::Node::List(mdast::List {
        ordered: false,
        start: None,
        spread: false,
        children,
        position: None,
    })
}

fn convert_task_items(node: &serde_json::Value) -> Vec<mdast::Node> {
    let Some(content) = node.get("content").and_then(|c| c.as_array()) else {
        return vec![];
    };

    content
        .iter()
        .filter_map(|item| {
            let item_type = item.get("type")?.as_str()?;
            if item_type == "taskItem" {
                Some(convert_task_item(item))
            } else {
                None
            }
        })
        .collect()
}

fn convert_task_item(node: &serde_json::Value) -> mdast::Node {
    let checked = node
        .get("attrs")
        .and_then(|a| a.get("checked"))
        .and_then(|c| c.as_bool());
    convert_list_item(node, checked)
}

fn convert_list_item(node: &serde_json::Value, checked: Option<bool>) -> mdast::Node {
    let content = node
        .get("content")
        .and_then(|c| c.as_array())
        .map(Vec::as_slice)
        .unwrap_or_default();
    // Élément espacé (image après une sous-liste) dont le premier paragraphe
    // est vide (issue 800) : la puce serait suivie d'une ligne vide et se
    // relirait comme un élément vide, la sous-liste et l'image sortant de la
    // liste. Dans une puce simple ou numérotée, ce paragraphe ne s'écrit pas
    // (« - - Sous »). Une tâche garde sa case sur la ligne de la puce : elle
    // reste serrée, l'image se relit alors dans le dernier sous-élément.
    let empty_head = content.first().is_some_and(is_empty_paragraph)
        && !content.get(1).is_some_and(|n| is_type(n, "image"));
    let spread = image_follows_list(content) && !(empty_head && checked.is_some());
    let children = match content {
        // Image déposée dans une puce vide (issue 800) : elle s'écrit sur la
        // ligne de la puce (« - ![a](…) »), comme côté TypeScript. Séparée
        // par une ligne vide, elle sortirait de la liste à la relecture : un
        // élément ne commence que par une seule ligne vide.
        [first, image, rest @ ..] if is_empty_paragraph(first) && is_type(image, "image") => {
            std::iter::once(wrap_block_image(convert_image(image)))
                .chain(rest.iter().filter_map(convert_node).map(wrap_block_image))
                .collect()
        }
        [_, rest @ ..] if spread && empty_head => rest
            .iter()
            .filter_map(convert_node)
            .map(wrap_block_image)
            .collect(),
        _ => convert_content(node),
    };
    mdast::Node::ListItem(mdast::ListItem {
        checked,
        spread,
        children,
        position: None,
    })
}

fn is_type(node: &serde_json::Value, node_type: &str) -> bool {
    node.get("type").and_then(|t| t.as_str()) == Some(node_type)
}

fn is_empty_paragraph(node: &serde_json::Value) -> bool {
    is_type(node, "paragraph")
        && node
            .get("content")
            .and_then(|c| c.as_array())
            .is_none_or(|c| c.is_empty())
}

/// Image de niveau bloc juste après une sous-liste du même élément
/// (issue 800). Dans un élément serré, le sérialiseur n'écrit pas de ligne
/// vide entre les deux, et l'image deviendrait une ligne de continuation du
/// dernier sous-élément (« - Point\n  - Sous-point\n  ![a](…) ») : l'élément
/// passe en espacé pour que l'image reste un paragraphe de cet élément.
fn image_follows_list(content: &[serde_json::Value]) -> bool {
    content.windows(2).any(|pair| {
        ["bulletList", "orderedList", "taskList"]
            .iter()
            .any(|list| is_type(&pair[0], list))
            && is_type(&pair[1], "image")
    })
}

fn convert_code_block(node: &serde_json::Value) -> mdast::Node {
    let lang = node
        .get("attrs")
        .and_then(|a| a.get("language"))
        .and_then(|l| l.as_str())
        .map(|s| s.to_string());

    let value = node
        .get("content")
        .and_then(|c| c.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|n| n.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();

    mdast::Node::Code(mdast::Code {
        value,
        lang,
        meta: None,
        position: None,
    })
}

fn convert_blockquote(node: &serde_json::Value) -> mdast::Node {
    let children = convert_content(node);
    mdast::Node::Blockquote(mdast::Blockquote {
        children,
        position: None,
    })
}

fn convert_horizontal_rule() -> mdast::Node {
    mdast::Node::ThematicBreak(mdast::ThematicBreak { position: None })
}

fn convert_hard_break() -> mdast::Node {
    mdast::Node::Break(mdast::Break { position: None })
}

fn convert_image(node: &serde_json::Value) -> mdast::Node {
    let attrs = node.get("attrs");
    let url = attrs
        .and_then(|a| a.get("src"))
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let alt = attrs
        .and_then(|a| a.get("alt"))
        .and_then(|a| a.as_str())
        .unwrap_or("")
        .to_string();
    let title = attrs
        .and_then(|a| a.get("title"))
        .and_then(|t| t.as_str())
        .map(|s| s.to_string());

    mdast::Node::Image(mdast::Image {
        url,
        alt,
        title,
        position: None,
    })
}

fn convert_mention(node: &serde_json::Value) -> mdast::Node {
    let attrs = node.get("attrs");
    let id = attrs
        .and_then(|a| a.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let typ = attrs
        .and_then(|a| a.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let label = attrs
        .and_then(|a| a.get("label"))
        .and_then(|v| v.as_str())
        .unwrap_or("");

    mdast::Node::Html(mdast::Html {
        value: format!(
            r#"<mention data-id="{}" data-type="{}" data-label="{}"></mention>"#,
            id, typ, label
        ),
        position: None,
    })
}

fn convert_text(node: &serde_json::Value) -> Option<mdast::Node> {
    let text = node.get("text")?.as_str()?;
    Some(mdast::Node::Text(mdast::Text {
        value: text.to_string(),
        position: None,
    }))
}

fn convert_inline_content(node: &serde_json::Value) -> Vec<mdast::Node> {
    let Some(content) = node.get("content").and_then(|c| c.as_array()) else {
        return vec![];
    };

    content.iter().filter_map(convert_inline_node).collect()
}

fn convert_inline_node(node: &serde_json::Value) -> Option<mdast::Node> {
    let node_type = node.get("type")?.as_str()?;

    match node_type {
        "text" => convert_text_with_marks(node),
        "hardBreak" => Some(convert_hard_break()),
        "image" => Some(convert_image(node)),
        t if t.starts_with("mention-") => Some(convert_mention(node)),
        _ => None,
    }
}

fn convert_text_with_marks(node: &serde_json::Value) -> Option<mdast::Node> {
    let text = node.get("text")?.as_str()?;
    let marks = node.get("marks").and_then(|m| m.as_array());

    let text_node = mdast::Node::Text(mdast::Text {
        value: text.to_string(),
        position: None,
    });

    let Some(marks) = marks else {
        return Some(text_node);
    };

    let mut result = text_node;

    for mark in marks.iter().rev() {
        let mark_type = mark.get("type").and_then(|t| t.as_str());
        result = match mark_type {
            Some("bold") | Some("strong") => mdast::Node::Strong(mdast::Strong {
                children: vec![result],
                position: None,
            }),
            Some("italic") | Some("em") => mdast::Node::Emphasis(mdast::Emphasis {
                children: vec![result],
                position: None,
            }),
            Some("code") => {
                if let mdast::Node::Text(t) = result {
                    mdast::Node::InlineCode(mdast::InlineCode {
                        value: t.value,
                        position: None,
                    })
                } else {
                    result
                }
            }
            Some("link") => {
                let url = mark
                    .get("attrs")
                    .and_then(|a| a.get("href"))
                    .and_then(|h| h.as_str())
                    .unwrap_or("")
                    .to_string();
                let title = mark
                    .get("attrs")
                    .and_then(|a| a.get("title"))
                    .and_then(|t| t.as_str())
                    .map(|s| s.to_string());

                mdast::Node::Link(mdast::Link {
                    url,
                    title,
                    children: vec![result],
                    position: None,
                })
            }
            Some("strike") => mdast::Node::Delete(mdast::Delete {
                children: vec![result],
                position: None,
            }),
            _ => result,
        };
    }

    Some(result)
}
