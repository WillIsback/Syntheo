import { DOMParser, DOMSerializer, Schema } from "prosemirror-model";
import { describe, expect, it } from "vitest";

import { imageNodeSpec } from "./image-view";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: {},
    image: imageNodeSpec,
  },
});

describe("imageNodeSpec, dessin (issue 755)", () => {
  it("n'a pas de scène de dessin par défaut", () => {
    expect(schema.nodes.image!.create().attrs.drawingSceneId).toBeNull();
  });

  it("garde la scène du dessin à l'aller-retour DOM", () => {
    const node = schema.nodes.image!.create({
      src: "asset://dessin-1.png",
      attachmentId: "dessin-1.png",
      drawingSceneId: "dessin-1.scene.json",
    });
    const dom = DOMSerializer.fromSchema(schema).serializeNode(node);
    expect((dom as HTMLElement).getAttribute("data-drawing-scene-id")).toBe(
      "dessin-1.scene.json",
    );
    const wrapper = document.createElement("div");
    wrapper.append(dom);
    const parsed = DOMParser.fromSchema(schema).parse(wrapper);
    expect(parsed.firstChild?.attrs.drawingSceneId).toBe("dessin-1.scene.json");
  });
});
