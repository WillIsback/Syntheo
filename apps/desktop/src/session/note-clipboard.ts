import {
  writeHtml as pluginWriteHtml,
  writeText as pluginWriteText,
} from "@tauri-apps/plugin-clipboard-manager";

import { md2json, parseJsonContent } from "@syntheo/editor/markdown";
import { commands as fsSyncCommands } from "@syntheo/plugin-fs-sync";
import { toast } from "@syntheo/ui/components/ui/toast";

import { MAX_IMAGE_COUNT, getBase64ByteLength } from "~/ai/image-budget";
import { readImageAttachment } from "~/session/attachment-images";
import {
  clipboardImageIds,
  noteClipboardHtml,
} from "~/session/note-clipboard-html";
import { noteContentToPortableMarkdown } from "~/session/summary-markdown";

// « Copier » riche d'une note (issue 807, plans C2 à C4) : `text/html` avec
// les images jointes en `data:`, et `text/plain` en Markdown portable.
//
// Sous WebKitGTK 2.52 (essai du 2026-11-29), `navigator.clipboard.write`
// appelé plus de 5 s environ après le clic échoue (`NotAllowedError`, fin de
// l'activation transitoire), alors qu'un `ClipboardItem` à promesses, créé et
// écrit dans le gestionnaire du clic, réussit même si son contenu arrive 6 s
// plus tard. L'écriture part donc avant tout `await` ; la lecture des images
// se fait dans la promesse du HTML.
//
// Replis, dans l'ordre : `writeHtml` du greffon clipboard-manager, avec le
// même HTML et le même texte brut (sans geste requis : une note lourde dont
// la préparation dépasse les 5 s ne finit pas en texte seul), puis texte
// seul. WebView2 non essayé.
//
// Journal : une ligne par copie, `[copy:<voie>/<erreurs>] …`, relayée par le
// greffon tracing dans `app.log`. Dans les versions publiées, seule
// l'étiquette entre crochets y est gardée : la voie et les noms d'erreur y
// sont donc écrits, et rien d'autre (ni contenu, ni HTML, ni identifiant).

/** Poids total des images lues pour une copie (octets décodés). */
export const MAX_CLIPBOARD_IMAGE_BYTES = 16 * 1024 * 1024;

function isJsonContent(content: string): boolean {
  return content.startsWith("{");
}

/** Texte brut copié : le Markdown portable des sorties texte. */
export function noteClipboardText(content: string | null | undefined): string {
  const trimmed = content?.trim() ?? "";
  if (!trimmed) return "";
  // Corps hérité en Markdown : copié tel quel, comme avant.
  if (!isJsonContent(trimmed)) return trimmed;
  return noteContentToPortableMarkdown(trimmed).trim();
}

function noteDocument(content: string | null | undefined) {
  const trimmed = content?.trim() ?? "";
  return isJsonContent(trimmed)
    ? parseJsonContent(trimmed)
    : md2json(trimmed, { stripRemoteImages: true });
}

/**
 * Adresses `data:` des images jointes lues, par identifiant. Au plus
 * `MAX_IMAGE_COUNT` images gardées, chacune lue par le lecteur de la synthèse
 * (liste blanche de formats, 8 Mo), et `MAX_CLIPBOARD_IMAGE_BYTES` en tout ;
 * une image non lue garde son texte alternatif dans le HTML. La lecture
 * s'arrête dès que l'un des deux plafonds est atteint : les images suivantes
 * ne sont pas lues.
 */
export async function readClipboardImages(
  sessionId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const images = new Map<string, string>();
  if (ids.length === 0) return images;
  // Échecs muets : la ligne `[copy:…]` est la seule de la copie, et
  // l'erreur de fs-sync peut porter un identifiant ou un chemin.
  const listed = await fsSyncCommands
    .attachmentList(sessionId)
    .catch(() => ({ status: "error" as const }));
  if (listed.status === "error") return images;
  const byId = new Map(listed.data.map((a) => [a.attachmentId, a]));
  let total = 0;
  for (const id of ids) {
    // Le plafond compte les images gardées : une illisible ne prend pas de
    // place (issue 807).
    if (images.size >= MAX_IMAGE_COUNT) break;
    const attachment = byId.get(id);
    if (!attachment) continue;
    const image = await readImageAttachment(sessionId, attachment, {
      quiet: true,
    }).catch(() => null);
    if (!image) continue;
    const bytes = getBase64ByteLength(image.base64);
    // Total atteint : les suivantes ne sont pas lues (dix photos de 7 Mo ne
    // font pas lire 70 Mo pour deux gardées).
    if (total + bytes > MAX_CLIPBOARD_IMAGE_BYTES) break;
    total += bytes;
    images.set(id, `data:${image.mimeType};base64,${image.base64}`);
  }
  return images;
}

async function clipboardHtml(
  content: string | null | undefined,
  sessionId: string,
): Promise<string> {
  const doc = noteDocument(content);
  const images = await readClipboardImages(sessionId, clipboardImageIds(doc));
  return noteClipboardHtml(doc, images);
}

/** Longueur maximale d'une étiquette gardée dans `app.log` (greffon tracing). */
const LOG_LABEL_MAX_LEN = 40;

/**
 * Nom d'une erreur s'il a la forme d'un identifiant de code
 * (`NotAllowedError`), sinon `Unknown` ; jamais son message.
 */
function errorName(error: unknown): string {
  const name =
    error instanceof Error || error instanceof DOMException
      ? String(error.name)
      : "";
  return /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) ? name : "Unknown";
}

type CopyWay = "web" | "plugin" | "text" | "failed";

function logCopy(way: CopyWay, errors: unknown[]): void {
  const label = ["copy:" + way, ...errors.map(errorName)]
    .join("/")
    .slice(0, LOG_LABEL_MAX_LEN);
  if (way === "failed") {
    console.warn(`[${label}] note not copied`);
  } else if (errors.length > 0) {
    console.warn(`[${label}] note copied`);
  } else {
    console.info(`[${label}] note copied`);
  }
}

async function writeTextOnly(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Le greffon n'attend pas de geste : utile si l'activation a expiré.
  }
  try {
    await pluginWriteText(text);
    return true;
  } catch {
    return false;
  }
}

async function fallback(
  html: Promise<string>,
  text: string,
  webError: unknown,
): Promise<boolean> {
  try {
    await pluginWriteHtml(await html, text);
    logCopy("plugin", [webError]);
    return true;
  } catch (pluginError) {
    const copied = await writeTextOnly(text);
    logCopy(copied ? "text" : "failed", [webError, pluginError]);
    return copied;
  }
}

/**
 * Copie une note (mémo ou synthèse) : à appeler directement dans le
 * gestionnaire du clic, sans `await` avant. Résout `true` si quelque chose a
 * été copié (riche ou texte seul).
 */
export function copyNoteToClipboard(
  note: { content: string | null | undefined; sessionId: string },
  messages: { success: string; error: string },
): Promise<boolean> {
  const text = noteClipboardText(note.content);
  // Préparé une seule fois : la voie Web et le greffon copient le même HTML.
  const html = clipboardHtml(note.content, note.sessionId);
  // Rejet traité par `fallback` ; évite un rejet non suivi si la voie Web
  // réussit sans lire la promesse.
  html.catch(() => {});
  let written: Promise<void>;
  try {
    written = navigator.clipboard.write([
      new ClipboardItem({
        "text/html": html.then((s) => new Blob([s], { type: "text/html" })),
        "text/plain": Promise.resolve(new Blob([text], { type: "text/plain" })),
      }),
    ]);
  } catch (error) {
    written = Promise.reject(error);
  }
  return written
    .then(
      () => {
        logCopy("web", []);
        return true;
      },
      (error: unknown) => fallback(html, text, error),
    )
    .then((copied) => {
      if (copied) {
        toast.success(messages.success);
      } else {
        toast.error(messages.error);
      }
      return copied;
    });
}
