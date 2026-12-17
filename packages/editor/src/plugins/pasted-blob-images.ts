import type { Node as ProseMirrorNode } from "prosemirror-model";
import { NodeSelection, Plugin, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

import {
  type FileHandlerConfig,
  FileUploadError,
  type FileUploadResult,
  selectAfter,
} from "./file-handler";

// Issue 867 : sous WebKitGTK, une capture collée n'arrive pas dans
// l'événement paste (aucun fichier, `handlePaste` du gestionnaire de
// fichiers ne voit rien) ; la WebView insère elle-même une
// <img src="blob:…">, que ProseMirror lit en nœud image sans pièce jointe.
// Enregistrée telle quelle, cette adresse ne vit que le temps de la page :
// l'image disparaît au redémarrage et la synthèse ne la voit pas. Ce plugin
// lit le blob, l'enregistre par `onFileUpload` et pointe le nœud sur la
// pièce jointe.
//
// - Seules les adresses blob: sont lues, jamais http(s), file: ou data:.
// - Formats PNG, JPEG, GIF et WebP seulement, nommés « image.<ext> ».
// - Registre du module, partagé par les éditeurs de la WebView : un blob
//   n'est enregistré qu'une fois. Un nœud qui revient (annuler, rétablir,
//   éditeur rouvert) est pointé d'après le résultat, sans nouvel envoi.
// - Pointage et retrait hors historique : Ctrl+Z ne ramène pas l'adresse.
// - Échec d'une image collée (autre format, blob illisible, enregistrement
//   refusé, par exemple plus de 4 Mio) : l'image est retirée, au lieu de
//   rester en blob: puis d'être perdue au redémarrage, et
//   `onFileUploadError` reçoit l'erreur, une seule fois.
// - Blob trouvé à l'ouverture d'un éditeur et absent du registre : tenté
//   sans message. Encore vivant, il est enregistré ; mort (note enregistrée
//   avant ce correctif), il reste tel quel.
// - Issue 950 : WebKitGTK laisse la sélection de nœud sur l'image qu'il vient
//   d'insérer ; la touche suivante, ou le collage suivant, la remplaçait. Le
//   curseur passe après une image blob: nouvelle restée sélectionnée. Une
//   image déjà présente, sélectionnée par l'utilisateur, le reste.

type Outcome =
  | { status: "saved"; saved: FileUploadResult }
  | { status: "failed" }
  | { status: "unreadable" };

const outcomes = new Map<string, Promise<Outcome>>();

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

async function readBlob(src: string): Promise<Blob | null> {
  try {
    const response = await fetch(src);
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}

/**
 * Lit et enregistre le blob. `silent` (blob trouvé à l'ouverture) : aucun
 * message, et un blob illisible n'est pas retiré.
 */
async function saveBlob(
  src: string,
  config: FileHandlerConfig,
  silent: boolean,
): Promise<Outcome> {
  const blob = await readBlob(src);
  const type = blob?.type.split(";")[0]!.trim().toLowerCase() ?? "";
  const extension = SAVED_IMAGE_EXTENSIONS[type];
  const file = new File(blob ? [blob] : [], `image.${extension ?? "bin"}`, {
    type,
  });
  const fail = (outcome: Outcome, error: Error): Outcome => {
    if (!silent) config.onFileUploadError?.(error, file);
    return outcome;
  };
  if (!blob) {
    return silent
      ? { status: "unreadable" }
      : fail(
          { status: "failed" },
          new FileUploadError("unreadable", "Could not read pasted image"),
        );
  }
  if (!extension) {
    return fail(
      { status: "failed" },
      new FileUploadError(
        "unsupported_type",
        `Unsupported pasted image type: ${type || "unknown"}`,
      ),
    );
  }
  try {
    return { status: "saved", saved: await config.onFileUpload!(file) };
  } catch (error) {
    console.error("Failed to upload pasted image:", error);
    if (!silent) config.onFileUploadError?.(error, file);
    return { status: "failed" };
  }
}

/** Pointe ou retire, hors historique, chaque nœud encore sur `src`. */
function applyOutcome(view: EditorView, src: string, outcome: Outcome) {
  if (view.isDestroyed || outcome.status === "unreadable") return;
  const tr = view.state.tr;
  const positions: number[] = [];
  view.state.doc.descendants((node, pos) => {
    if (isUnsavedBlobImage(node) && node.attrs.src === src) {
      positions.push(pos);
    }
  });
  for (const pos of positions.reverse()) {
    const node = view.state.doc.nodeAt(pos)!;
    if (outcome.status === "saved") {
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        src: outcome.saved.url,
        attachmentId: outcome.saved.attachmentId,
      });
    } else {
      tr.delete(pos, pos + node.nodeSize);
    }
  }
  if (tr.docChanged) view.dispatch(tr.setMeta("addToHistory", false));
}

export function pastedBlobImagesPlugin(config: FileHandlerConfig) {
  return new Plugin({
    key: new PluginKey("pastedBlobImages"),
    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged)) return null;
      const selection = newState.selection;
      if (
        !(selection instanceof NodeSelection) ||
        !isUnsavedBlobImage(selection.node) ||
        unsavedBlobSources(oldState.doc).has(selection.node.attrs.src as string)
      ) {
        return null;
      }
      return selectAfter(newState.tr, selection.to);
    },
    view(view) {
      const waiting = new Set<string>();
      const handle = (view: EditorView, silent: boolean) => {
        for (const src of unsavedBlobSources(view.state.doc)) {
          if (waiting.has(src)) continue;
          let outcome = outcomes.get(src);
          if (!outcome) {
            outcome = saveBlob(src, config, silent);
            outcomes.set(src, outcome);
          }
          waiting.add(src);
          void outcome.then((result) => {
            waiting.delete(src);
            applyOutcome(view, src, result);
          });
        }
      };
      if (config.onFileUpload) handle(view, true);
      return {
        update(view, prevState) {
          if (config.onFileUpload && view.state.doc !== prevState.doc) {
            handle(view, false);
          }
        },
      };
    },
  });
}
