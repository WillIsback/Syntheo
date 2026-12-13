import type { Node as PMNode } from "prosemirror-model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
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

// Issue 988 : après un collage ou un dépôt, la sélection restait sur le
// nœud inséré (NodeSelection, sans repère visible) et la frappe le
// remplaçait. Le curseur est placé juste après lui, dans la même
// transaction (annuler la défait en un pas) ; un paragraphe vide est créé
// quand rien ne peut recevoir le texte à cet endroit.
function insertBlock(view: EditorView, node: PMNode, pos?: number) {
  const tr =
    pos != null
      ? view.state.tr.insert(pos, node)
      : view.state.tr.replaceSelectionWith(node);
  const after = insertedEnd(tr, node, pos);
  if (after != null) placeCaretAfter(tr, after);
  view.dispatch(tr.scrollIntoView());
}

function insertedEnd(tr: Transaction, node: PMNode, pos?: number) {
  if (pos == null) {
    const { selection } = tr;
    if (selection instanceof NodeSelection && selection.node === node) {
      return selection.to;
    }
  }
  let end: number | null = null;
  tr.doc.descendants((child, at) => {
    if (end != null) return false;
    if (child === node) end = at + child.nodeSize;
    return true;
  });
  return end;
}

export function placeCaretAfter(tr: Transaction, after: number) {
  const $after = tr.doc.resolve(after);
  if ($after.parent.inlineContent) {
    tr.setSelection(TextSelection.create(tr.doc, after));
    return;
  }
  if ($after.nodeAfter?.isTextblock) {
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
    return;
  }
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  if (
    !paragraph ||
    !$after.parent.canReplaceWith($after.index(), $after.index(), paragraph)
  ) {
    return;
  }
  tr.insert(after, paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, after + 1));
}

export function fileHandlerPlugin(config: FileHandlerConfig) {
  function insertImage(
    view: EditorView,
    url: string,
    attachmentId: string | null,
    pos?: number,
  ) {
    const imageType = view.state.schema.nodes.image;
    insertBlock(view, imageType.create({ src: url, attachmentId }), pos);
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
    insertBlock(view, attachmentType.create(attrs), pos);
  }

  async function handleFiles(view: EditorView, files: File[], pos?: number) {
    for (const file of files) {
      if (config.onFileUpload) {
        try {
          const result = await config.onFileUpload(file);
          if (isImageFile(file)) {
            insertImage(view, result.url, result.attachmentId, pos);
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
          }
        } catch (error) {
          console.error("Failed to upload file:", error);
          config.onFileUploadError?.(error, file);
        }
      } else if (isImageFile(file)) {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
          insertImage(view, reader.result as string, null, pos);
        };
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
