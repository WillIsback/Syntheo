import { describe, expect, it } from "vitest";

import { FolderImageStore } from "./folder-image-store";

import {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
  MAX_TOTAL_IMAGE_BYTES,
} from "~/ai/image-budget";

function image(bytes: number, materialId = "mat-schema.png") {
  return {
    base64: btoa("x".repeat(bytes)),
    mimeType: "image/png",
    filename: "schema.png",
    materialId,
  };
}

/** Réservation qui doit réussir. */
function take(store: FolderImageStore, sizeHint?: number) {
  const result = store.reserve(sizeHint);
  if (!result.ok) throw new Error(`réservation refusée : ${result.reason}`);
  return result.reservation;
}

describe("FolderImageStore", () => {
  it("réserve 128 Ko par image de taille inconnue jusqu'à 768 Ko", () => {
    const store = new FolderImageStore();
    const reservations = [];
    for (;;) {
      const result = store.reserve();
      if (!result.ok) {
        expect(result.reason).toBe("bytes");
        break;
      }
      reservations.push(result.reservation);
    }

    expect(reservations).toHaveLength(MAX_TOTAL_IMAGE_BYTES / MAX_IMAGE_BYTES);
    expect(reservations.every((r) => r.targetBytes === MAX_IMAGE_BYTES)).toBe(
      true,
    );
    expect(store.usedBytes).toBe(MAX_TOTAL_IMAGE_BYTES);
  });

  it("réserve la taille annoncée du fichier, plafonnée à 128 Ko", () => {
    const store = new FolderImageStore();
    expect(take(store, 60 * 1024).targetBytes).toBe(60 * 1024);
    expect(take(store, 0).targetBytes).toBe(MAX_IMAGE_BYTES);
    expect(take(store, 5 * MAX_IMAGE_BYTES).targetBytes).toBe(MAX_IMAGE_BYTES);
    expect(store.usedBytes).toBe(60 * 1024 + 2 * MAX_IMAGE_BYTES);
  });

  it("accepte 10 petites images en parallèle, puis refuse au nombre", () => {
    const store = new FolderImageStore();
    for (let index = 0; index < MAX_IMAGE_COUNT; index += 1) {
      take(store, 60 * 1024);
    }

    expect(store.usedBytes).toBe(MAX_IMAGE_COUNT * 60 * 1024);
    expect(store.reserve(1)).toEqual({ ok: false, reason: "count" });
  });

  it("refuse au budget d'octets quand il est épuisé avant le nombre", () => {
    const store = new FolderImageStore();
    for (let index = 0; index < 6; index += 1) take(store, MAX_IMAGE_BYTES);

    expect(store.reserve(1_000)).toEqual({ ok: false, reason: "bytes" });
  });

  it("ne réserve que le reste du budget quand l'image annoncée le dépasse", () => {
    const store = new FolderImageStore();
    for (let index = 0; index < 7; index += 1) take(store, 100 * 1024);

    expect(take(store, 100 * 1024).targetBytes).toBe(
      MAX_TOTAL_IMAGE_BYTES - 7 * 100 * 1024,
    );
  });

  it("agrandit une réservation tant que le budget le permet", () => {
    const store = new FolderImageStore();
    const reservation = take(store, 1_000);
    store.grow(reservation, 50 * 1024);
    expect(reservation.targetBytes).toBe(50 * 1024);
    expect(store.usedBytes).toBe(50 * 1024);

    // Jamais au-delà de 128 Ko par image.
    store.grow(reservation, 5 * MAX_IMAGE_BYTES);
    expect(reservation.targetBytes).toBe(MAX_IMAGE_BYTES);

    // Jamais au-delà du budget du tour : le reste seulement.
    const other = take(store, 1_000);
    for (let index = 0; index < 4; index += 1) take(store, MAX_IMAGE_BYTES);
    take(store, 100 * 1024);
    const remaining = MAX_TOTAL_IMAGE_BYTES - store.usedBytes;
    store.grow(other, MAX_IMAGE_BYTES);
    expect(remaining).toBeLessThan(MAX_IMAGE_BYTES - 1_000);
    expect(other.targetBytes).toBe(1_000 + remaining);
    expect(store.usedBytes).toBe(MAX_TOTAL_IMAGE_BYTES);

    // Sans effet sur une réservation close, ni pour rétrécir.
    store.release(other);
    store.grow(other, MAX_IMAGE_BYTES);
    store.grow(reservation, 10);
    expect(store.usedBytes).toBe(MAX_TOTAL_IMAGE_BYTES - other.targetBytes);
    expect(reservation.targetBytes).toBe(MAX_IMAGE_BYTES);
  });

  it("ne garde que la taille réelle après dépôt et refuse la onzième image", () => {
    const store = new FolderImageStore();
    for (let index = 0; index < MAX_IMAGE_COUNT; index += 1) {
      const reservation = take(store);
      expect(store.commit(reservation, `appel-${index}`, image(300))).toBe(
        true,
      );
    }

    expect(store.size).toBe(MAX_IMAGE_COUNT);
    expect(store.usedBytes).toBe(MAX_IMAGE_COUNT * 300);
    expect(store.reserve()).toEqual({ ok: false, reason: "count" });
    expect(store.get("appel-3")?.filename).toBe("schema.png");
  });

  it("rend la place une seule fois, et pas après un dépôt", () => {
    const store = new FolderImageStore();
    const first = take(store);
    store.release(first);
    store.release(first);
    expect(store.usedBytes).toBe(0);

    const second = take(store);
    store.commit(second, "appel-1", image(300));
    store.release(second);
    expect(store.usedBytes).toBe(300);
    expect(store.size).toBe(1);
  });

  it("refuse une image plus lourde que sa réservation et rend la place", () => {
    const store = new FolderImageStore();
    for (let index = 0; index < 5; index += 1) take(store);
    const reservation = take(store);
    expect(reservation.targetBytes).toBe(MAX_IMAGE_BYTES);

    expect(
      store.commit(reservation, "appel-1", image(MAX_IMAGE_BYTES + 3)),
    ).toBe(false);
    expect(store.get("appel-1")).toBeUndefined();
    expect(store.usedBytes).toBe(5 * MAX_IMAGE_BYTES);
  });

  // Identifiant d'appel réutilisé d'une étape à l'autre (serveurs qui
  // numérotent les appels de chaque réponse à partir de zéro) : l'image de
  // la première étape, annoncée « attached » au modèle, reste jointe.
  it("garde les images d'un identifiant d'appel réutilisé et les compte toutes", () => {
    const store = new FolderImageStore();
    store.commit(take(store), "appel-1", image(300, "mat-a"));
    store.commit(take(store), "appel-1", image(600, "mat-b"));

    expect(store.size).toBe(2);
    expect(store.usedBytes).toBe(900);
    expect(store.getAll("appel-1").map((stored) => stored.materialId)).toEqual([
      "mat-a",
      "mat-b",
    ]);
    expect(store.get("appel-1")?.materialId).toBe("mat-b");
    expect(store.getAll("appel-2")).toEqual([]);
    for (let index = 2; index < MAX_IMAGE_COUNT; index += 1) {
      store.commit(take(store), `appel-${index}`, image(300));
    }
    expect(store.reserve()).toEqual({ ok: false, reason: "count" });
  });

  // Même image relue dans le tour : chaque lecture compte dans le budget
  // (limite connue : le magasin ne reconnaît pas une relecture avant de
  // réserver ; la jonction, elle, ne l'envoie qu'une fois, voir
  // transport/folder-images.test.ts).
  it("compte deux fois la même image relue dans le tour", () => {
    const store = new FolderImageStore();
    store.commit(take(store), "appel-1", image(300));
    store.commit(take(store), "appel-2", image(300));

    expect(store.size).toBe(2);
    expect(store.usedBytes).toBe(600);
  });
});
