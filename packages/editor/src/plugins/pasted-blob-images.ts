import type { Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

import type { FileHandlerConfig } from "./file-handler";

// Issue 804 : sous WebKitGTK, une capture collée n'arrive pas dans
// l'événement paste (aucun fichier, `handlePaste` du gestionnaire de
// fichiers ne voit rien) ; la WebView insère elle-même une
// <img src="blob:…">, que ProseMirror lit en nœud image sans pièce jointe.
// Enregistrée telle quelle, cette adresse ne vit que le temps de la page, et
// la synthèse ne voit pas l'image. Ce plugin lit le blob, l'enregistre par
// `onFileUpload` et pointe le nœud sur la pièce jointe.
//
// - Seules les adresses blob: sont lues, jamais http(s), file: ou data:.
// - Formats PNG, JPEG, GIF et WebP seulement, nommés « image.<ext> ».
// - Un autre format, un blob illisible ou un enregistrement en échec
//   laissent l'image telle quelle et passent par `onFileUploadError`, une
//   seule fois : un blob n'est traité qu'une fois, même revu.
// - Une image blob: déjà présente à l'ouverture (adresse morte d'une note
//   enregistrée avant ce correctif) n'est pas lue.

const SAVED_IMAGE_EXTENSIONS: Record<string, string> = {
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function isUnsavedBlobImage(node: ProseMirrorNode): boolean {
  const src: unknown = node.attrs.src;
  return (
    node.type.name === "image" &&
    !node.attrs.attachmentId &&
    typeof src === "string" &&
    src.startsWith("blob:")
  );
}

function unsavedBlobSources(doc: ProseMirrorNode): Set<string> {
  const sources = new Set<string>();
  doc.descendants((node) => {
    if (isUnsavedBlobImage(node)) sources.add(node.attrs.src as string);
  });
  return sources;
}

async function readBlobImage(src: string): Promise<File | null> {
  try {
    const response = await fetch(src);
    if (!response.ok) return null;
    const blob = await response.blob();
    const type = blob.type.split(";")[0]!.trim().toLowerCase();
    const extension = SAVED_IMAGE_EXTENSIONS[type];
    return new File([blob], `image.${extension ?? "bin"}`, { type });
  } catch (error) {
    console.error("Failed to read pasted image:", error);
    return null;
  }
}

/** Pointe chaque nœud encore sur `src` vers la pièce jointe enregistrée. */
function pointAtAttachment(
  view: EditorView,
  src: string,
  saved: { url: string; attachmentId: string },
) {
  if (view.isDestroyed) return;
  const tr = view.state.tr;
  view.state.doc.descendants((node, pos) => {
    if (isUnsavedBlobImage(node) && node.attrs.src === src) {
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        src: saved.url,
        attachmentId: saved.attachmentId,
      });
    }
  });
  if (tr.docChanged) view.dispatch(tr);
}

async function saveBlobImage(
  view: EditorView,
  src: string,
  config: FileHandlerConfig,
) {
  const file = await readBlobImage(src);
  if (!file || !SAVED_IMAGE_EXTENSIONS[file.type]) {
    config.onFileUploadError?.(undefined, file ?? new File([], "image"));
    return;
  }
  try {
    const saved = await config.onFileUpload!(file);
    pointAtAttachment(view, src, saved);
  } catch (error) {
    console.error("Failed to upload pasted image:", error);
    config.onFileUploadError?.(error, file);
  }
}

export function pastedBlobImagesPlugin(config: FileHandlerConfig) {
  return new Plugin({
    key: new PluginKey("pastedBlobImages"),
    view(view) {
      const seen = unsavedBlobSources(view.state.doc);
      return {
        update(view, prevState) {
          if (!config.onFileUpload || view.state.doc === prevState.doc) {
            return;
          }
          for (const src of unsavedBlobSources(view.state.doc)) {
            if (seen.has(src)) continue;
            seen.add(src);
            void saveBlobImage(view, src, config);
          }
        },
      };
    },
  });
}
