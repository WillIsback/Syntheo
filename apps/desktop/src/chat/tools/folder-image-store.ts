// Images du dossier lues par le chat pendant un tour (issue 806). L'outil
// read_folder_material y dépose l'image sous l'identifiant de son appel
// d'outil ; le transport du chat crée un magasin par tour, le passe dans le
// contexte des outils et joint les images au dernier message de
// l'utilisateur (chat/transport/folder-images.ts). Rien de ce magasin
// n'entre dans la sortie de l'outil, qui est affichée et enregistrée.

import {
  type EnhanceImageContext,
  getBase64ByteLength,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_COUNT,
  MAX_TOTAL_IMAGE_BYTES,
} from "~/ai/image-budget";

/**
 * Image déposée : `materialId` (identifiant de la pièce du dossier, unique
 * d'un dossier à l'autre) distingue deux fichiers de même nom.
 */
export type FolderImage = EnhanceImageContext & {
  filename: string;
  materialId: string;
};

/** Part du budget du tour retenue pour une image en cours de préparation. */
export type FolderImageReservation = {
  readonly targetBytes: number;
};

/**
 * Issue d'une réservation : la place retenue, ou la limite du tour qui la
 * refuse (« count » : 10 images ; « bytes » : 768 Ko au total).
 */
export type FolderImageReserveResult =
  | { ok: true; reservation: FolderImageReservation }
  | { ok: false; reason: "count" | "bytes" };

type OpenReservation = { targetBytes: number };

/**
 * Budget du tour, le même que celui des images de la note : 128 Ko par
 * image, 768 Ko et 10 images au total. La réservation est synchrone : elle
 * se fait avant la lecture disque et la recompression (asynchrones), pour
 * que deux lectures parallèles ne comptent pas deux fois la même place.
 * Elle retient la taille annoncée du fichier (plafonnée à 128 Ko), pour que
 * dix petites images tiennent ensemble ; `grow` l'agrandit, toujours de
 * façon synchrone, si le fichier lu se révèle plus lourd qu'annoncé.
 */
export class FolderImageStore {
  // Plusieurs images par identifiant : certains serveurs numérotent les
  // appels de chaque réponse à partir de zéro, et un même identifiant
  // revient d'une étape à l'autre du tour.
  private readonly images = new Map<string, FolderImage[]>();
  private imageCount = 0;
  private readonly open = new Set<OpenReservation>();
  private reservedBytes = 0;
  private reservedCount = 0;

  /**
   * Retient la place d'une image d'environ `sizeHint` octets (taille
   * inconnue si absente ou nulle : 128 Ko), ou dit quelle limite est
   * atteinte.
   */
  reserve(sizeHint?: number): FolderImageReserveResult {
    if (this.reservedCount >= MAX_IMAGE_COUNT) {
      return { ok: false, reason: "count" };
    }
    const remaining = MAX_TOTAL_IMAGE_BYTES - this.reservedBytes;
    if (remaining <= 0) {
      return { ok: false, reason: "bytes" };
    }
    const wanted =
      sizeHint !== undefined && sizeHint > 0 ? sizeHint : MAX_IMAGE_BYTES;
    const targetBytes = Math.min(MAX_IMAGE_BYTES, remaining, wanted);
    const reservation: OpenReservation = { targetBytes };
    this.open.add(reservation);
    this.reservedBytes += targetBytes;
    this.reservedCount += 1;
    return { ok: true, reservation };
  }

  /**
   * Agrandit une réservation ouverte vers `bytes` (plafonné à 128 Ko par
   * image et au reste du budget du tour). Sans effet sur une réservation
   * close ou pour rétrécir. Synchrone : à appeler juste après la lecture
   * disque, avant toute autre attente.
   */
  grow(reservation: FolderImageReservation, bytes: number): void {
    const entry = reservation as OpenReservation;
    if (!this.open.has(entry)) return;
    const remaining = MAX_TOTAL_IMAGE_BYTES - this.reservedBytes;
    const targetBytes = Math.min(
      MAX_IMAGE_BYTES,
      bytes,
      entry.targetBytes + Math.max(0, remaining),
    );
    if (targetBytes <= entry.targetBytes) return;
    this.reservedBytes += targetBytes - entry.targetBytes;
    entry.targetBytes = targetBytes;
  }

  /** Rend la place d'une réservation abandonnée ; sans effet si déjà close. */
  release(reservation: FolderImageReservation): void {
    const entry = reservation as OpenReservation;
    if (!this.open.has(entry)) return;
    this.open.delete(entry);
    this.reservedBytes -= entry.targetBytes;
    this.reservedCount -= 1;
  }

  /**
   * Dépose l'image préparée et ne garde de la réservation que sa taille
   * réelle. Faux si la réservation est déjà close ou l'image trop lourde.
   */
  commit(
    reservation: FolderImageReservation,
    toolCallId: string,
    image: FolderImage,
  ): boolean {
    const entry = reservation as OpenReservation;
    const imageBytes = getBase64ByteLength(image.base64);
    if (!this.open.has(entry) || imageBytes > entry.targetBytes) {
      this.release(reservation);
      return false;
    }
    this.open.delete(entry);
    this.reservedBytes -= entry.targetBytes - imageBytes;
    // Identifiant déjà vu : l'image s'ajoute aux précédentes, qui restent
    // jointes (leur résultat d'outil a dit « attached »).
    this.images.set(toolCallId, [...this.getAll(toolCallId), image]);
    this.imageCount += 1;
    return true;
  }

  /** Images déposées sous cet identifiant, dans l'ordre des dépôts. */
  getAll(toolCallId: string): readonly FolderImage[] {
    return this.images.get(toolCallId) ?? [];
  }

  /** Dernière image déposée sous cet identifiant. */
  get(toolCallId: string): FolderImage | undefined {
    const images = this.getAll(toolCallId);
    return images[images.length - 1];
  }

  get size(): number {
    return this.imageCount;
  }

  /** Octets retenus pour le tour (images déposées et réservations ouvertes). */
  get usedBytes(): number {
    return this.reservedBytes;
  }
}
