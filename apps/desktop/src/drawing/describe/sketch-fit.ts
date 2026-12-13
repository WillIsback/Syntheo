// Le schéma ramené au croquis, après la réparation (issue 963, retours de
// William sur l'alpha 0.10.0-1). La passe complète le dessin sans y ajouter
// de boîte :
// - un nœud dont le libellé n'est écrit nulle part sur le croquis est
//   retiré avec ses liens, quelle que soit la source déclarée (alpha
//   0.10.0-2 : des boîtes tirées de la transcription arrivaient en
//   « croquis ») ; son libellé devient le détail du nœud dessiné auquel il
//   était lié, si ce nœud n'en a pas ; un nœud dessiné marqué « ajout » est
//   gardé, en « croquis » ; une faute corrigée (une ou deux lettres) compte
//   comme dessinée ;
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

/** Distance d'édition, arrêtée au-delà de `max`. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    if (Math.min(...row) > max) return false;
    previous = row;
  }
  return previous[b.length]! <= max;
}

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
    if (!k) return false;
    return drawn.some((d) => {
      if (k.includes(d) || d.includes(k)) return true;
      const tolerance = Math.min(k.length, d.length) >= 8 ? 2 : 1;
      return Math.min(k.length, d.length) >= 4 && within(k, d, tolerance);
    });
  };

  const groups = diagram.groups.map((group) => ({ ...group }));
  const kept = diagram.nodes.filter((node) => isDrawn(node.label));
  const removed = diagram.nodes.filter((node) => !isDrawn(node.label));
  let nodes = kept.map((node) => ({ ...node, source: "croquis" as const }));
  // Le libellé d'un nœud retiré redevient le détail du nœud dessiné lié.
  for (const gone of removed) {
    for (const link of diagram.links) {
      const other =
        link.from === gone.id
          ? link.to
          : link.to === gone.id
            ? link.from
            : null;
      const target = nodes.find((n) => n.id === other);
      if (target && !target.sub) {
        target.sub = truncateLabel(gone.label, L.sub);
        break;
      }
    }
  }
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
