// Entrées-sorties réelles des actions d'image (voir `image-export.ts`).
import { Image } from "@tauri-apps/api/image";
import { join } from "@tauri-apps/api/path";
import { writeImage } from "@tauri-apps/plugin-clipboard-manager";

import { commands as exportCommands } from "@syntheo/plugin-export";

import type { CopyIo, SaveIo } from "./image-export";

import { resolveExportFolder } from "~/session/components/outer-header/overflow/export-folder";

async function decode(png: Uint8Array) {
  const bitmap = await createImageBitmap(
    new Blob([png as BlobPart], { type: "image/png" }),
  );
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  return { bitmap, canvas, ctx };
}

export const copyIo: CopyIo = {
  writeWeb: (png) =>
    navigator.clipboard.write([new ClipboardItem({ "image/png": png })]),
  writeNative: async (png) => {
    const { bitmap, canvas, ctx } = await decode(png);
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const image = await Image.new(
      new Uint8Array(rgba.buffer),
      canvas.width,
      canvas.height,
    );
    await writeImage(image);
  },
};

export const saveIo: SaveIo = {
  folder: async () => (await resolveExportFolder())?.path ?? null,
  // Lu à l'appel : les tests qui simulent `@tauri-apps/api/path` sans `join`
  // importent ce module par le menu des notes.
  join: (folder, name) => join(folder, name),
  choose: async (defaultPath, extension) => {
    const choice = await exportCommands.chooseExportPath(
      defaultPath,
      extension,
    );
    if (choice.status === "error") throw new Error(choice.error);
    return choice.data;
  },
  // JPEG : pas de transparence, fond blanc comme le PNG clair.
  toJpeg: async (png) => {
    const { bitmap, canvas, ctx } = await decode(png);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!blob) throw new Error("JPEG encoding failed");
    return new Uint8Array(await blob.arrayBuffer());
  },
  write: async (path, bytes) => {
    const result = await exportCommands.exportImage(path, Array.from(bytes));
    if (result.status === "error") throw new Error(result.error);
  },
};
