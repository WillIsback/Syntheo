import type { Node as ProseMirrorNode } from "prosemirror-model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

export type FileUploadResult = {
  url: string;
  attachmentId: string;
  path: string;
};

export type FileDropResult = boolean | void | { remainingFiles: File[] };

export type FileHandlerConfig = {
  onDrop?: (
    files: File[],
    pos?: number,
    items?: DataTransferItemList,
  ) => FileDropResult;
  onPaste?: (files: File[], items?: DataTransferItemList) => FileDropResult;
  onFileUpload?: (file: File) => Promise<FileUploadResult>;
  onFileUploadError?: (error: unknown, file: File) => void;
};

/**
 * Échec d'ajout d'un fichier dont l'interface traduit la cause (issue 871) :
 * le message reste technique, en anglais, pour le journal.
 */
export type FileUploadErrorReason =
  | "too_large"
  | "unreadable"
  | "unsupported_type";

export class FileUploadError extends Error {
  readonly reason: FileUploadErrorReason;

  constructor(reason: FileUploadErrorReason, message: string) {
    super(message);
    this.name = "FileUploadError";
    this.reason = reason;
  }
}

const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function isImageFile(file: File) {
  return IMAGE_MIME_TYPES.includes(file.type);
}

function isFileDropRemainder(
  result: FileDropResult,
): result is { remainingFiles: File[] } {
  return Boolean(
    result &&
    typeof result === "object" &&
    "remainingFiles" in result &&
    Array.isArray(result.remainingFiles),
  );
}

// Curseur vide juste après `end` (issues 870 et 858) : dans le texte qui
// suit, au début du bloc de texte suivant, ou dans un paragraphe ajouté.
// Une sélection laissée sur le nœud inséré le ferait remplacer par la
// touche suivante, ou par l'image collée suivante.
export function selectAfter(tr: Transaction, end: number) {
  const $end = tr.doc.resolve(end);
  if ($end.parent.inlineContent) {
    return tr.setSelection(TextSelection.create(tr.doc, end));
  }
  if ($end.nodeAfter?.isTextblock) {
    return tr.setSelection(TextSelection.create(tr.doc, end + 1));
  }
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  const index = $end.index();
  if (paragraph && $end.parent.canReplaceWith(index, index, paragraph)) {
    tr.insert(end, paragraph.create());
    return tr.setSelection(TextSelection.create(tr.doc, end + 1));
  }
  return tr.setSelection(Selection.near(tr.doc.resolve(end), 1));
}

// Insère `node` à `pos` (dépôt) ou à la place de la sélection (collage),
// puis place le curseur après lui, dans la même transaction : un Ctrl+Z la
// défait en un pas, et la frappe ne remplace plus le nœud (issue 988). Un
// dépôt passe par le curseur : une image déposée dans un paragraphe est
// placée après lui, et `mapping.map(pos)` pointait alors avant l'image
// (issue 950).
function insertNode(view: EditorView, node: ProseMirrorNode, pos?: number) {
  const tr = view.state.tr;
  if (pos != null) {
    tr.setSelection(Selection.near(tr.doc.resolve(pos)));
  }
  tr.replaceSelectionWith(node);
  const selection = tr.selection;
  const end =
    selection instanceof NodeSelection && selection.node === node
      ? selection.to
      : selection.from;
  view.dispatch(selectAfter(tr, end).scrollIntoView());
}

export function fileHandlerPlugin(config: FileHandlerConfig) {
  function insertImage(
    view: EditorView,
    url: string,
    attachmentId: string | null,
    pos?: number,
  ) {
    const imageType = view.state.schema.nodes.image;
    insertNode(view, imageType.create({ src: url, attachmentId }), pos);
  }

  function insertFileAttachment(
    view: EditorView,
    attrs: {
      attachmentId: string;
      name: string;
      mimeType: string;
      src: string;
      path: string;
      size: number;
    },
    pos?: number,
  ) {
    const attachmentType = view.state.schema.nodes.fileAttachment;
    if (!attachmentType) return;
    insertNode(view, attachmentType.create(attrs), pos);
  }

  // Issue 950 : le premier fichier va à la position du dépôt, les suivants
  // au curseur, placé après le précédent. Insérés tous à la même position,
  // ils arrivaient en ordre inverse, et le texte tapé ensuite se glissait
  // entre eux.
  async function handleFiles(
    view: EditorView,
    files: File[],
    dropPos?: number,
  ) {
    let pos = dropPos;
    const inserted = () => {
      pos = undefined;
    };
    for (const file of files) {
      if (config.onFileUpload) {
        try {
          const result = await config.onFileUpload(file);
          if (isImageFile(file)) {
            insertImage(view, result.url, result.attachmentId, pos);
            inserted();
          } else {
            insertFileAttachment(
              view,
              {
                attachmentId: result.attachmentId,
                name: file.name,
                mimeType: file.type,
                src: result.url,
                path: result.path,
                size: file.size,
              },
              pos,
            );
            inserted();
          }
        } catch (error) {
          console.error("Failed to upload file:", error);
          config.onFileUploadError?.(error, file);
        }
      } else if (isImageFile(file)) {
        const reader = new FileReader();
        const url = await new Promise<string | null>((resolve) => {
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(file);
        });
        if (url) {
          insertImage(view, url, null, pos);
          inserted();
        }
      }
    }
  }

  return new Plugin({
    key: new PluginKey("fileHandler"),
    props: {
      handleDOMEvents: {
        // Nœud déjà sélectionné (un dessin, une image) : ProseMirror ne note
        // pas le nœud glissé et retire au dépôt « la sélection », qui a pu
        // devenir un curseur vide pendant le glisser ; le nœud était alors
        // dupliqué (QA de l'alpha 0.10.0-3). Il est noté ici, juste après le
        // début du glisser ; ProseMirror le suit ensuite dans le document.
        dragstart(view) {
          const selection = view.state.selection;
          if (!(selection instanceof NodeSelection)) return false;
          queueMicrotask(() => {
            const dragging = view.dragging as { node?: NodeSelection } | null;
            if (dragging && !dragging.node) dragging.node = selection;
          });
          return false;
        },
      },
      handleDrop(view, event) {
        // Glisser interne (déplacer un dessin, un schéma, une image) :
        // WebKitGTK y joint l'image en fichier ; ProseMirror déplace le nœud.
        if (view.dragging) return false;
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (files.length === 0) return false;

        event.preventDefault();
        const pos = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        })?.pos;

        if (config.onDrop) {
          const result = config.onDrop(files, pos, event.dataTransfer?.items);
          if (result === true) return true;
          if (result === false) return false;
          if (isFileDropRemainder(result)) {
            if (result.remainingFiles.length === 0) return true;

            void handleFiles(view, result.remainingFiles, pos).catch(
              (error) => {
                console.error("Failed to handle dropped files:", error);
              },
            );
            return true;
          }
        }

        void handleFiles(view, files, pos).catch((error) => {
          console.error("Failed to handle dropped files:", error);
        });
        return true;
      },

      handlePaste(view, event) {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return false;

        if (config.onPaste) {
          const result = config.onPaste(files, event.clipboardData?.items);
          if (result === true) return true;
          if (result === false) return false;
          if (isFileDropRemainder(result)) {
            if (result.remainingFiles.length === 0) return true;

            void handleFiles(view, result.remainingFiles).catch((error) => {
              console.error("Failed to handle pasted files:", error);
            });
            return true;
          }
        }

        void handleFiles(view, files).catch((error) => {
          console.error("Failed to handle pasted files:", error);
        });
        return true;
      },
    },
  });
}
