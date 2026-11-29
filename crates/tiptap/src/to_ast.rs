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
/// d'une citation ; issue 800) : posée seule dans un paragraphe, comme
/// `wrapBlockImages` côté TypeScript. Laissée nue, elle rendait phrastique tout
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
    // Décisions prises sur les nœuds mdast convertis, pas sur le JSON
    // (issue 800) : `convert_node` abandonne `fileAttachment`, `table`,
    // `session`, `clip`, et `convert_inline_node` abandonne `appLink`. Un
    // paragraphe de tête vide au rendu, ou séparé de l'image par un nœud
    // abandonné, doit se traiter comme un paragraphe vide du JSON.
    let mut nodes: Vec<mdast::Node> = node
        .get("content")
        .and_then(|c| c.as_array())
        .map(|content| content.iter().filter_map(convert_node).collect())
        .unwrap_or_default();
    // Le correctif de l'issue 800 ne touche que les éléments qui contiennent
    // une image de bloc. Les autres gardent la sortie d'avant : retirer leurs
    // paragraphes vides faisait d'un paragraphe placé après une sous-liste ou
    // une citation une ligne paresseuse de celle-ci, et écrivait la tête vide
    // d'une tâche devant un bloc de code « - [ ] ```js », qui n'ouvre pas de
    // bloc de code.
    if !nodes.iter().any(|n| matches!(n, mdast::Node::Image(_))) {
        return mdast::Node::ListItem(mdast::ListItem {
            checked,
            spread: false,
            children: nodes,
            position: None,
        });
    }
    // Paragraphes vides de tête (issue 800) : ils n'écrivent rien, mais
    // `join_defaults` met une ligne vide entre deux paragraphes, et une puce
    // suivie d'une ligne vide se relit comme un élément vide : ce qui suit
    // sort de la liste. Ils sont retirés quand le premier nœud restant est un
    // paragraphe ou une image : l'image déposée dans une puce vide s'écrit
    // sur la ligne de la puce (« - ![a](…) »), comme côté TypeScript. Devant
    // un autre bloc, une seule tête vide reste : sur la ligne de la puce,
    // « - [ ] ```js », « - [ ] ## T » ou « - [ ] *** » ne se relisent pas
    // comme le bloc. Les paragraphes vides intérieurs restent : ils écrivent
    // des lignes vides, qui séparent un paragraphe suivant d'une sous-liste
    // ou d'une citation (sans elles, il devient une ligne paresseuse).
    let heads = nodes
        .iter()
        .take_while(|n| is_empty_paragraph(Some(n)))
        .count();
    if heads > 0 {
        let keep = match nodes.get(heads) {
            Some(mdast::Node::Paragraph(_) | mdast::Node::Image(_)) => 0,
            _ => 1,
        };
        nodes.drain(..heads - keep);
    }
    // Élément espacé (image ou paragraphe après une sous-liste ou une
    // citation) dont le premier paragraphe est vide (issue 800) : la puce
    // serait suivie d'une ligne vide et se relirait comme un élément vide, la
    // sous-liste et l'image sortant de la liste. Dans une puce simple ou numérotée, ce
    // paragraphe ne s'écrit pas (« - - Sous »). Une tâche garde sa case sur
    // la ligne de la puce : elle reste serrée, l'image se relit alors dans le
    // dernier sous-élément.
    let empty_head = is_empty_paragraph(nodes.first());
    let spread = block_follows_container(&nodes) && !(empty_head && checked.is_some());
    if spread && empty_head {
        nodes.remove(0);
    }
    mdast::Node::ListItem(mdast::ListItem {
        checked,
        spread,
        children: nodes.into_iter().map(wrap_block_image).collect(),
        position: None,
    })
}

fn is_empty_paragraph(node: Option<&mdast::Node>) -> bool {
    matches!(node, Some(mdast::Node::Paragraph(p)) if p.children.is_empty())
}

/// Image de niveau bloc ou paragraphe non vide juste après une sous-liste ou
/// une citation du même élément (issue 800 ; appelé seulement pour un élément
/// qui contient une image). Dans un élément serré, le sérialiseur n'écrit pas
/// de ligne vide entre les deux, et le bloc deviendrait une ligne de
/// continuation du dernier sous-élément (« - Point\n  - Sous-point\n  ![a](…) »,
/// « - a\n  - Sous\n  t ») ou une ligne paresseuse de la citation
/// (« - Point\n  > q\n  ![a](…) ») : l'élément passe en espacé pour que le
/// bloc reste un paragraphe de cet élément. Un paragraphe vide après le
/// conteneur écrit déjà des lignes vides : il ne compte pas.
fn block_follows_container(nodes: &[mdast::Node]) -> bool {
    nodes.windows(2).any(|pair| {
        matches!(pair[0], mdast::Node::List(_) | mdast::Node::Blockquote(_))
            && match &pair[1] {
                mdast::Node::Image(_) => true,
                mdast::Node::Paragraph(p) => !p.children.is_empty(),
                _ => false,
            }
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

    crate::phrasing_merge::merge_adjacent_deletes(content.iter().filter_map(convert_inline_node))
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
    // Un blanc seul barré n'a rien à montrer, et ses marqueurs ne se
    // relisent pas : il s'écrit en texte simple, sans son gras ni son
    // italique (suite de l'issue 830). Un blanc sans barré garde ses marques
    // et la sortie d'avant : les retirer laissait des `**` sans fermant
    // (« **Voir **[**u**](u)&#x20; »).
    let blank = text.chars().all(char::is_whitespace)
        && marks
            .iter()
            .any(|mark| mark.get("type").and_then(|t| t.as_str()) == Some("strike"));

    for mark in marks.iter().rev() {
        let mark_type = mark.get("type").and_then(|t| t.as_str());
        if blank
            && matches!(
                mark_type,
                Some("bold" | "strong" | "italic" | "em" | "strike")
            )
        {
            continue;
        }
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
