// Enregistrement d'un dessin (issue 755) : un PNG et sa scène JSON, deux
// pièces jointes de la session, inscrites au catalogue comme toute image de
// note (synchronisation chiffrée comprise). Un échec retire ce qui a été écrit.
import { t } from "@lingui/core/macro";

import { parseSketchScene, type SketchScene } from "../sketch/scene";
import { describeSketch } from "../sketch/structure";
import type { DrawingImageAttrs } from "./frame-state";

export type DrawingStoreDeps = {
  save: (
    sessionId: string,
    data: Uint8Array,
    filename: string,
  ) => Promise<{ attachmentId: string; path: string }>;
  read: (sessionId: string, attachmentId: string) => Promise<Uint8Array>;
  remove: (sessionId: string, attachmentId: string) => Promise<void>;
  catalog: (input: {
    sessionId: string;
    attachmentId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
  }) => Promise<void>;
  toSrc: (path: string) => string;
  uuid: () => string;
  sha256?: (bytes: ArrayBuffer) => Promise<string>;
};

const MAX_ALT = 160;

export function drawingAlt(scene: SketchScene): string {
  // Sur une ligne : un retour dans ![alt](…) casserait l'image (QA 0.10.0-12).
  const texts = describeSketch(scene.elements).map((text) =>
    text.replace(/\s+/g, " ").trim(),
  );
  if (texts.length === 0) return t`Drawing`;
  // QA 0.10.0-17 (D-C4) : la ponctuation suit la langue (catalogue).
  const list = texts.join(", ");
  const alt = t`Drawing: ${list}`;
  return alt.length > MAX_ALT ? `${alt.slice(0, MAX_ALT - 1)}…` : alt;
}

export async function digest(deps: DrawingStoreDeps, bytes: Uint8Array) {
  const copy = bytes.slice().buffer;
  if (deps.sha256) return deps.sha256(copy);
  const hash = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function saveDrawing(
  deps: DrawingStoreDeps,
  sessionId: string,
  input: { png: Uint8Array; scene: SketchScene },
): Promise<DrawingImageAttrs> {
  const base = `dessin-${deps.uuid()}`;
  const sceneBytes = new TextEncoder().encode(JSON.stringify(input.scene));
  const files = [
    { filename: `${base}.png`, data: input.png, contentType: "image/png" },
    {
      filename: `${base}.scene.json`,
      data: sceneBytes,
      contentType: "application/json",
    },
  ];
  const written: string[] = [];
  const saved: { attachmentId: string; path: string }[] = [];
  try {
    for (const file of files) {
      const result = await deps.save(sessionId, file.data, file.filename);
      written.push(result.attachmentId);
      saved.push(result);
      await deps.catalog({
        sessionId,
        attachmentId: result.attachmentId,
        filename: file.filename,
        contentType: file.contentType,
        sizeBytes: file.data.byteLength,
        sha256: await digest(deps, file.data),
      });
    }
  } catch (error) {
    await Promise.all(
      written.map((id) => deps.remove(sessionId, id).catch(() => undefined)),
    );
    throw error;
  }
  const [png, sceneFile] = saved as [(typeof saved)[0], (typeof saved)[0]];
  return {
    src: deps.toSrc(png.path),
    attachmentId: png.attachmentId,
    drawingSceneId: sceneFile.attachmentId,
    alt: drawingAlt(input.scene),
  };
}

/** Scène d'un dessin à rééditer ; `null` si elle manque ou est illisible. */
export async function loadDrawingScene(
  deps: Pick<DrawingStoreDeps, "read">,
  sessionId: string,
  sceneId: string,
): Promise<SketchScene | null> {
  try {
    const bytes = await deps.read(sessionId, sceneId);
    const parsed = parseSketchScene(
      JSON.parse(new TextDecoder().decode(bytes)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
