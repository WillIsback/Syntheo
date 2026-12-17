// Vignette de glisser d'une image (alpha 0.10.0-3, retour de William) : au
// lieu d'une grande copie de l'image sous le pointeur, une petite vignette.
const MAX_SIDE = 96;

export function thumbnailSize(width: number, height: number) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function setDragThumbnail(
  dataTransfer: DataTransfer | null,
  image: HTMLImageElement | null,
) {
  if (!dataTransfer || !image?.complete || !image.naturalWidth) return;
  const { width, height } = thumbnailSize(
    image.naturalWidth,
    image.naturalHeight,
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.style.cssText =
    "position:fixed;top:-1000px;left:-1000px;border-radius:6px;pointer-events:none";
  try {
    canvas.getContext("2d")?.drawImage(image, 0, 0, width, height);
  } catch {
    // Image illisible (origine) : la vignette reste vide, le glisser marche.
  }
  // La vignette doit être dans le document au moment du glisser.
  document.body.appendChild(canvas);
  dataTransfer.setDragImage(canvas, width / 2, height / 2);
  setTimeout(() => canvas.remove(), 0);
}
