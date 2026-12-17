import { describe, expect, it, vi } from "vitest";

import {
  copyDrawingImage,
  imageFileName,
  saveDrawingImage,
} from "./image-export";

// Copier ou enregistrer un croquis ou un schéma en image (spec Dessin § 11.4).
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff]);

describe("copie d'un dessin en image", () => {
  it("écrit le PNG par la voie Web, lancée dans le geste", async () => {
    const order: string[] = [];
    const io = {
      writeWeb: vi.fn(async (png: Promise<Blob>) => {
        order.push("web");
        expect((await png).type).toBe("image/png");
      }),
      writeNative: vi.fn(),
    };
    const done = copyDrawingImage(async () => {
      order.push("read");
      return PNG;
    }, io);
    // La voie Web part dans le geste, sans attendre la lecture du PNG
    // (activation du geste, WebKitGTK).
    expect(io.writeWeb).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["read", "web"]);
    await expect(done).resolves.toBe(true);
    expect(io.writeNative).not.toHaveBeenCalled();
  });

  it("passe par le greffon si la voie Web échoue", async () => {
    const io = {
      writeWeb: vi.fn(async () => {
        throw new Error("NotAllowedError");
      }),
      writeNative: vi.fn(async () => {}),
    };
    await expect(copyDrawingImage(async () => PNG, io)).resolves.toBe(true);
    expect(io.writeNative).toHaveBeenCalledWith(PNG);
  });

  it("dit l'échec si aucune voie ne copie", async () => {
    const fail = async () => {
      throw new Error("x");
    };
    await expect(
      copyDrawingImage(async () => PNG, { writeWeb: fail, writeNative: fail }),
    ).resolves.toBe(false);
  });
});

describe("enregistrement d'un dessin en image", () => {
  function io(chosen: string | null) {
    return {
      folder: vi.fn(async () => "/home/a/Téléchargements"),
      join: async (a: string, b: string) => `${a}/${b}`,
      choose: vi.fn(async () => chosen),
      toJpeg: vi.fn(async () => JPEG),
      write: vi.fn(async () => {}),
    };
  }

  it("propose le dossier d'export et écrit le PNG au chemin choisi", async () => {
    const deps = io("/home/a/Croquis.png");
    await expect(
      saveDrawingImage(
        { read: async () => PNG, name: "Croquis", format: "png" },
        deps,
      ),
    ).resolves.toBe("saved");
    expect(deps.choose).toHaveBeenCalledWith(
      "/home/a/Téléchargements/Croquis.png",
      "png",
    );
    expect(deps.write).toHaveBeenCalledWith("/home/a/Croquis.png", PNG);
    expect(deps.toJpeg).not.toHaveBeenCalled();
  });

  it("convertit en JPEG sur fond blanc quand le JPEG est choisi", async () => {
    const deps = io("/home/a/Croquis.jpg");
    await saveDrawingImage(
      { read: async () => PNG, name: "Croquis", format: "jpg" },
      deps,
    );
    expect(deps.choose).toHaveBeenCalledWith(
      "/home/a/Téléchargements/Croquis.jpg",
      "jpg",
    );
    expect(deps.toJpeg).toHaveBeenCalledWith(PNG);
    expect(deps.write).toHaveBeenCalledWith("/home/a/Croquis.jpg", JPEG);
  });

  it("n'écrit rien si la boîte de dialogue est fermée", async () => {
    const deps = io(null);
    await expect(
      saveDrawingImage(
        { read: async () => PNG, name: "Croquis", format: "png" },
        deps,
      ),
    ).resolves.toBe("cancelled");
    expect(deps.write).not.toHaveBeenCalled();
  });

  it("nomme le fichier sans caractère interdit, avec la date", () => {
    expect(imageFileName("Schéma: a/b", new Date("2026-12-13T10:00:00Z"))).toBe(
      "Schéma_ a_b 2026-12-13",
    );
  });
});

// QA de l'alpha 0.10.0-3 : « Copier l'image » copiait sans aucun message.
// Sous WebKitGTK, l'écriture Web peut ne jamais répondre : après 2 s, la
// voie du greffon prend le relais, et le résultat est annoncé.
describe("copie dont la voie Web ne répond pas", () => {
  it("passe au greffon après 2 s et annonce la copie", async () => {
    vi.useFakeTimers();
    try {
      const writeNative = vi.fn(() => Promise.resolve());
      const result = copyDrawingImage(() => Promise.resolve(PNG), {
        writeWeb: () => new Promise<void>(() => {}),
        writeNative,
      });
      await vi.advanceTimersByTimeAsync(2001);
      await expect(result).resolves.toBe(true);
      expect(writeNative).toHaveBeenCalledWith(PNG);
    } finally {
      vi.useRealTimers();
    }
  });
});
