// Copier ou enregistrer un croquis ou un schéma en image (spec Dessin
// § 11.4). Le PNG est celui de la pièce jointe, rendu en thème clair : il se
// colle tel quel dans un traitement de texte ou une messagerie.
//
// Copie : comme la copie de note (`session/note-clipboard.ts`), l'écriture
// Web part dans le geste, avant toute lecture, avec un `ClipboardItem` à
// promesse (WebKitGTK refuse une écriture faite plus de 5 s après le clic).
// Repli : `writeImage` du greffon clipboard-manager, avec une image RVBA
// (sans la fonction `image-png` de Tauri, qui n'est pas compilée).
//
// Enregistrement : « Enregistrer sous », ouvert dans le dossier d'export ;
// le greffon d'export écrit le fichier au chemin choisi, après avoir
// vérifié que c'est un PNG ou un JPEG.

export type ImageFormat = "png" | "jpg";

/** Délai de la voie Web : sous WebKitGTK, elle peut ne jamais répondre. */
const WEB_COPY_TIMEOUT_MS = 2000;

export type CopyIo = {
  writeWeb: (png: Promise<Blob>) => Promise<void>;
  writeNative: (png: Uint8Array) => Promise<void>;
};

/** À appeler directement dans le gestionnaire du geste, sans `await` avant. */
export function copyDrawingImage(
  read: () => Promise<Uint8Array>,
  io: CopyIo,
): Promise<boolean> {
  const bytes = read();
  bytes.catch(() => {});
  let web: Promise<void>;
  try {
    web = io.writeWeb(
      bytes.then((png) => new Blob([png as BlobPart], { type: "image/png" })),
    );
  } catch (error) {
    web = Promise.reject(error);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("web clipboard did not answer")),
      WEB_COPY_TIMEOUT_MS,
    );
  });
  return Promise.race([web, timeout])
    .finally(() => clearTimeout(timer))
    .then(
      () => true,
      async (error: unknown) => {
        console.warn("[drawing] web image copy failed", error);
        try {
          await io.writeNative(await bytes);
          return true;
        } catch (nativeError) {
          console.warn("[drawing] native image copy failed", nativeError);
          return false;
        }
      },
    );
}

export type SaveIo = {
  /** Dossier d'export (paramètres, sinon Téléchargements), ou `null`. */
  folder: () => Promise<string | null>;
  join: (folder: string, name: string) => Promise<string>;
  /** « Enregistrer sous » : chemin choisi, `null` si fermé. */
  choose: (
    defaultPath: string,
    extension: ImageFormat,
  ) => Promise<string | null>;
  toJpeg: (png: Uint8Array) => Promise<Uint8Array>;
  write: (path: string, bytes: Uint8Array) => Promise<void>;
};

export async function saveDrawingImage(
  request: {
    read: () => Promise<Uint8Array>;
    name: string;
    format: ImageFormat;
  },
  io: SaveIo,
): Promise<"saved" | "cancelled"> {
  const fileName = `${request.name}.${request.format}`;
  const folder = await io.folder();
  const defaultPath = folder ? await io.join(folder, fileName) : fileName;
  const path = await io.choose(defaultPath, request.format);
  if (!path) return "cancelled";
  const png = await request.read();
  const bytes = request.format === "jpg" ? await io.toJpeg(png) : png;
  await io.write(path, bytes);
  return "saved";
}

/** Nom de fichier proposé : le nom donné et la date du jour. */
export function imageFileName(name: string, now = new Date()): string {
  const safe = name.replace(/[<>:"/\\|?*]/g, "_").trim() || "image";
  return `${safe} ${now.toISOString().slice(0, 10)}`;
}
