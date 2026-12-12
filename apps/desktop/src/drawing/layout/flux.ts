// Gabarit « flux » (spec § 5) : elkjs `layered`, routage orthogonal, graine
// fixe, groupes en nœuds composés, ordre du modèle respecté. elkjs (EPL-2.0,
// 474 Ko gzip) est chargé par `import()` au premier schéma de ce type. Trop
// large de gauche à droite, le flux est refait de haut en bas.
import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";

import type { Diagram } from "../describe/diagram-schema";
import { type DiagramScene, diagramSceneSchema } from "../diagram/scene";
import {
  bottomSpace,
  contentTop,
  DESIGN_WIDTH,
  GROUP_PAD,
  GROUP_TOP,
  type LayoutOptions,
  MARGIN,
  naturalWidth,
  nodeHeight,
  sceneBox,
  sceneGroups,
  sceneLink,
  sceneNodes,
  toneOf,
} from "./common";

let elk: Promise<ELK> | null = null;

function loadElk(): Promise<ELK> {
  elk ??= import("elkjs/lib/elk.bundled.js").then(
    ({ default: Elk }) => new Elk(),
  );
  return elk;
}

const LINK_LABEL_H = 16;

function graphOf(
  diagram: Diagram,
  o: LayoutOptions,
  direction: "RIGHT" | "DOWN",
): ElkNode {
  const leaf = (id: string): ElkNode => {
    const node = diagram.nodes.find((n) => n.id === id)!;
    const width = naturalWidth(node, o);
    return { id, width, height: nodeHeight(node, width, o) };
  };
  const children: ElkNode[] = [
    ...diagram.groups.map((g) => ({
      id: g.id,
      layoutOptions: {
        "elk.padding": `[top=${GROUP_TOP},left=${GROUP_PAD},bottom=${GROUP_PAD},right=${GROUP_PAD}]`,
        "elk.nodeSize.constraints": "MINIMUM_SIZE",
        "elk.nodeSize.minimum": "(160, 80)",
      },
      children: diagram.nodes
        .filter((n) => n.group === g.id)
        .map((n) => leaf(n.id)),
    })),
    ...diagram.nodes.filter((n) => !n.group).map((n) => leaf(n.id)),
  ];
  const edges: ElkExtendedEdge[] = diagram.links.map((link, i) => ({
    id: `e${i}`,
    sources: [link.from],
    targets: [link.to],
    ...(link.label
      ? {
          labels: [
            {
              text: link.label,
              width: Math.ceil(o.measureLink(link.label)) + 8,
              height: LINK_LABEL_H,
            },
          ],
        }
      : {}),
  }));
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.randomSeed": "1",
      "elk.spacing.nodeNode": "32",
      "elk.layered.spacing.nodeNodeBetweenLayers": "56",
      "elk.layered.spacing.edgeNodeBetweenLayers": "20",
      "elk.spacing.edgeLabel": "4",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "org.eclipse.elk.json.shapeCoords": "ROOT",
      "org.eclipse.elk.json.edgeCoords": "ROOT",
    },
    children,
    edges,
  };
}

function flatten(node: ElkNode, out: Map<string, ElkNode>) {
  for (const child of node.children ?? []) {
    out.set(child.id, child);
    flatten(child, out);
  }
  return out;
}

function allEdges(node: ElkNode, out: ElkExtendedEdge[] = []) {
  out.push(...(node.edges ?? []));
  for (const child of node.children ?? []) allEdges(child, out);
  return out;
}

export async function layoutFlux(
  diagram: Diagram,
  o: LayoutOptions,
): Promise<DiagramScene> {
  const engine = await loadElk();
  const width = o.width ?? DESIGN_WIDTH;
  const avail = width - MARGIN * 2;
  const prefer = diagram.direction === "bas" ? "DOWN" : "RIGHT";
  let root = await engine.layout(graphOf(diagram, o, prefer));
  if (prefer === "RIGHT" && (root.width ?? 0) > avail) {
    const down = await engine.layout(graphOf(diagram, o, "DOWN"));
    if ((down.width ?? 0) < (root.width ?? 0)) root = down;
  }

  const rootW = root.width ?? 0;
  const dx = MARGIN + Math.max(0, (avail - rootW) / 2);
  const dy = contentTop(diagram);
  const shapes = flatten(root, new Map());
  const tone = toneOf(diagram);
  const el: DiagramScene["el"] = {};
  for (const [id, shape] of shapes) {
    el[id] = sceneBox(
      id,
      {
        x: (shape.x ?? 0) + dx,
        y: (shape.y ?? 0) + dy,
        w: shape.width ?? 1,
        h: shape.height ?? 1,
      },
      tone(id),
    );
  }

  const byEdge = new Map(allEdges(root).map((e) => [e.id, e]));
  const links = diagram.links.flatMap((link, i) => {
    const section = byEdge.get(`e${i}`)?.sections?.[0];
    if (!section) return [];
    const points = [
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ].map((p): [number, number] => [
      Math.round((p.x + dx) * 10) / 10,
      Math.round((p.y + dy) * 10) / 10,
    ]);
    const label = byEdge.get(`e${i}`)?.labels?.[0];
    const labelAt: [number, number] | undefined =
      label && label.x !== undefined && label.y !== undefined
        ? [
            Math.round(label.x + dx + (label.width ?? 0) / 2),
            Math.round(label.y + dy + (label.height ?? 0) / 2),
          ]
        : undefined;
    return [sceneLink(link, points, labelAt)];
  });

  const bottom = dy + (root.height ?? 0);
  return diagramSceneSchema.parse({
    version: 1,
    type: diagram.type,
    title: diagram.title,
    style: null,
    width: Math.ceil(Math.max(width, rootW + MARGIN * 2)),
    height: Math.ceil(bottom + bottomSpace(diagram)),
    groups: sceneGroups(diagram),
    nodes: sceneNodes(diagram),
    links,
    el,
  });
}
