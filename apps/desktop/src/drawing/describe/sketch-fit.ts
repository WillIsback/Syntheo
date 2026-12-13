// Le schéma ramené au croquis, après la réparation (issue 963, retours de
// William sur l'alpha 0.10.0-1). La passe complète le dessin sans y ajouter
// de boîte :
// - un nœud « ajout » dont le libellé n'est écrit nulle part sur le croquis
//   est retiré, avec ses liens ; marqué « ajout » à tort, un nœud dessiné
//   est gardé, en « croquis » ;
// - un cadre dessiné autour de boîtes devient un groupe du schéma (le nœud
//   homonyme s'y fond, ses liens vont au groupe), avec le libellé dessiné,
//   et les nœuds de ses boîtes y sont rangés, sauf si le modèle les a déjà
//   rangés ailleurs.
// Rien ne change si le résultat n'est pas un schéma valide.
import type { SketchScene, SketchShape } from "../sketch/scene";
import {
  type Diagram,
  DIAGRAM_LIMITS as L,
  diagramSchema,
} from "./diagram-schema";
import { fold, slug, truncateLabel } from "./repair";
import { clean, contains, isShape } from "./sketch-text";

function key(value: string): string {
  return fold(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function fitDiagramToSketch(
  diagram: Diagram,
  scene: SketchScene,
): Diagram {
  const shapes = scene.elements.filter(isShape);
  const textsOf = (shape: SketchShape) =>
    scene.elements
      .flatMap((e) =>
        e.type === "text" && e.in === shape.id && clean(e.text) ? [e] : [],
      )
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((t) => clean(t.text));
  const childrenOf = (shape: SketchShape) =>
    shapes.filter(
      (other) =>
        contains(shape, other) &&
        !shapes.some(
          (mid) =>
            mid !== shape && contains(shape, mid) && contains(mid, other),
        ),
    );

  const containers = shapes.flatMap((shape) => {
    const children = childrenOf(shape);
    const label = textsOf(shape).join(" ");
    return children.length && label ? [{ label, children }] : [];
  });

  const drawn = scene.elements.flatMap((e) =>
    e.type === "text" && key(clean(e.text)) ? [key(clean(e.text))] : [],
  );
  const isDrawn = (label: string) => {
    const k = key(label);
    return Boolean(k) && drawn.some((d) => k.includes(d) || d.includes(k));
  };

  const groups = diagram.groups.map((group) => ({ ...group }));
  let nodes = diagram.nodes.flatMap((node) => {
    if (node.source !== "ajout") return [{ ...node }];
    return isDrawn(node.label) ? [{ ...node, source: "croquis" as const }] : [];
  });
  const taken = () => new Set([...groups, ...nodes].map((item) => item.id));

  for (const container of containers) {
    const wanted = key(container.label);
    let group = groups.find((g) => key(g.label) === wanted);
    if (group) {
      group.label = truncateLabel(container.label, L.groupLabel);
    } else {
      if (groups.length >= L.groups) continue;
      // Le modèle a fait du cadre un nœud : il devient le groupe, et ses
      // liens vont au groupe (même identifiant).
      const asNode = nodes.find((n) => key(n.label) === wanted);
      let id = asNode?.id;
      if (asNode) {
        nodes = nodes.filter((n) => n !== asNode);
      } else {
        const base = slug(container.label) || "groupe";
        const ids = taken();
        id = base;
        for (let n = 2; ids.has(id); n++) id = `${base}-${n}`.slice(0, L.id);
      }
      group = { id: id!, label: truncateLabel(container.label, L.groupLabel) };
      groups.push(group);
    }
    for (const child of container.children) {
      const words = textsOf(child).map(key).filter(Boolean);
      if (!words.length) continue;
      const node = nodes.find((n) => {
        const label = key(n.label);
        return (
          label === words.join(" ") || words.every((w) => label.includes(w))
        );
      });
      if (node && !node.group) node.group = group.id;
    }
  }

  const ends = new Set([...groups, ...nodes].map((item) => item.id));
  const links = diagram.links.filter(
    (link) => ends.has(link.from) && ends.has(link.to),
  );
  const parsed = diagramSchema.safeParse({ ...diagram, groups, nodes, links });
  return parsed.success ? parsed.data : diagram;
}
