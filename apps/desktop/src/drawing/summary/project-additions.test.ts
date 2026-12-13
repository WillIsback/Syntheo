import { describe, expect, it } from "vitest";

import { sketch } from "../describe/bench/sketch-builder";
import { completeSkeleton, EMPTY_COMPLETION } from "../describe/completion";
import { buildSkeleton } from "../describe/skeleton";
import type { SketchElement } from "../sketch/scene";
import { projectAdditions, withDeclined } from "./project-additions";

// Point 3 de la QA 0.10.0-5, option A « Dans le croquis » (décision de
// William) : à « Modifier le croquis », les boîtes que le modèle a ajoutées
// au schéma sont reportées dans le croquis, en pointillé, pour être
// déplacées, réécrites ou supprimées comme le reste.
const drawn = sketch(680, 300)
  .box("a", ["Collecte"], 30, 60)
  .box("b", ["Tri"], 260, 60)
  .arrow("a", "b")
  .done();

const diagram = {
  nodes: [
    { id: "collecte", label: "Collecte", origin: "croquis" as const },
    { id: "tri", label: "Tri", origin: "croquis" as const },
    { id: "relecture", label: "Relecture", origin: "ajout" as const },
  ],
  links: [
    { from: "collecte", to: "tri", origin: "croquis" as const },
    {
      from: "tri",
      to: "relecture",
      label: "chaque soir",
      origin: "ajout" as const,
    },
  ],
};

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxOf = (e: SketchElement): Box | null =>
  e.type === "rect" || e.type === "ellipse" ? e : null;

describe("report des ajouts du modèle dans le croquis", () => {
  it("projette chaque boîte ajoutée, son texte et sa flèche, marqués", () => {
    const { scene, projected } = projectAdditions(drawn, diagram);
    const added = scene.elements.filter((e) => e.origin === "ajout");
    const rect = added.find((e) => e.type === "rect")!;
    expect(rect).toBeTruthy();
    expect(projected).toEqual({ [rect.id]: "Relecture" });
    expect(
      added.find((e) => e.type === "text" && e.in === rect.id),
    ).toMatchObject({
      text: "Relecture",
    });
    const arrow = added.find((e) => e.type === "arrow")!;
    expect(arrow).toMatchObject({ from: "b", to: rect.id });
    expect(
      added.some(
        (e) =>
          e.type === "text" &&
          e.text === "chaque soir" &&
          arrow.type === "arrow" &&
          arrow.label === e.id,
      ),
    ).toBe(true);
    // Les éléments dessinés restent tels quels.
    expect(scene.elements.slice(0, drawn.elements.length)).toEqual(
      drawn.elements,
    );
  });

  it("place la boîte dans le cadre, sans chevaucher le dessin", () => {
    const { scene, projected } = projectAdditions(drawn, diagram);
    const rect = scene.elements.find(
      (e) => e.id === Object.keys(projected)[0],
    )!;
    const box = boxOf(rect)!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.w).toBeLessThanOrEqual(scene.width);
    expect(box.y + box.h).toBeLessThanOrEqual(scene.height);
    for (const e of drawn.elements) {
      const other = boxOf(e);
      if (other) expect(overlaps(box, other)).toBe(false);
    }
  });

  it("met la boîte au bout d'une flèche dessinée vers rien", () => {
    const open = {
      ...drawn,
      elements: [
        ...drawn.elements,
        {
          id: "f9",
          type: "arrow" as const,
          ink: "green" as const,
          x1: 400,
          y1: 90,
          x2: 470,
          y2: 200,
          from: "b",
        },
      ],
    };
    const { scene, projected } = projectAdditions(open, {
      ...diagram,
      links: [
        diagram.links[0]!,
        { from: "tri", to: "relecture", origin: "croquis" as const },
      ],
    });
    const id = Object.keys(projected)[0]!;
    expect(scene.elements.find((e) => e.id === "f9")).toMatchObject({ to: id });
    expect(
      scene.elements.filter((e) => e.type === "arrow" && e.origin === "ajout"),
    ).toEqual([]);
  });

  it("ne change rien sans ajout", () => {
    const only = {
      ...diagram,
      nodes: diagram.nodes.slice(0, 2),
      links: diagram.links.slice(0, 1),
    };
    expect(projectAdditions(drawn, only)).toEqual({
      scene: drawn,
      projected: {},
    });
  });

  it("relu par le squelette, l'ajout reporté reste un ajout et n'est pas doublé", () => {
    const { scene } = projectAdditions(drawn, diagram);
    const result = completeSkeleton(buildSkeleton(scene)!, EMPTY_COMPLETION)!;
    expect(result.nodes.filter((n) => n.label === "Relecture")).toEqual([
      expect.objectContaining({ source: "ajout" }),
    ]);
    expect(result.links.find((l) => l.to === "relecture")).toMatchObject({
      from: "tri",
      source: "ajout",
      label: "chaque soir",
    });
  });

  it("retient une boîte ajoutée supprimée, pas une boîte réécrite", () => {
    const { scene, projected } = projectAdditions(drawn, diagram);
    const id = Object.keys(projected)[0]!;
    const rewritten = {
      ...scene,
      elements: scene.elements.map((e) =>
        e.type === "text" && e.in === id ? { ...e, text: "Contrôle" } : e,
      ),
    };
    expect(withDeclined(rewritten, scene, projected).declined).toBeUndefined();
    const removed = {
      ...scene,
      elements: scene.elements.filter(
        (e) => e.id !== id && !(e.type === "text" && e.in === id),
      ),
    };
    expect(withDeclined(removed, scene, projected).declined).toEqual([
      "Relecture",
    ]);
    // Un refus déjà retenu est gardé.
    const again = withDeclined(drawn, { ...drawn, declined: ["Accueil"] }, {});
    expect(again.declined).toEqual(["Accueil"]);
  });

  // QA 0.10.0-6 : à la 2e ouverture de « Modifier le croquis », un ajout
  // (« Controle final ») apparaissait deux fois. Un ajout déjà dans le
  // croquis, même réécrit, n'est pas reporté de nouveau.
  it("ne reporte pas une seconde fois un ajout déjà dans le croquis, même réécrit", () => {
    const first = projectAdditions(drawn, diagram).scene;
    const reread = (scene: typeof first) => {
      const result = completeSkeleton(buildSkeleton(scene)!, EMPTY_COMPLETION)!;
      return {
        nodes: result.nodes.map((n) => ({
          id: n.id,
          label: n.label,
          origin: n.source,
        })),
        links: result.links.map((l) => ({
          from: l.from,
          to: l.to,
          origin: l.source,
          ...(l.label ? { label: l.label } : {}),
        })),
      };
    };
    const second = projectAdditions(first, reread(first));
    expect(second.projected).toEqual({});
    expect(second.scene).toEqual(first);

    const id = Object.keys(projectAdditions(drawn, diagram).projected)[0]!;
    const rewritten = {
      ...first,
      elements: first.elements.map((e) =>
        e.type === "text" && e.in === id ? { ...e, text: "Contrôle final" } : e,
      ),
    };
    const third = projectAdditions(rewritten, reread(rewritten));
    expect(
      third.scene.elements.filter(
        (e) => e.type === "rect" && e.origin === "ajout",
      ),
    ).toHaveLength(1);
  });
});
