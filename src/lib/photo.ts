/** Is this avatar a photo (a link or an inline image) rather than an emoji? */
export function isPhoto(avatar: string): boolean {
  return /^https?:\/\//.test(avatar) || /^data:image\//.test(avatar) || /^blob:/.test(avatar);
}

/** Output size of a profile photo, in pixels (square). Plenty for the biggest avatar on a 3x screen. */
export const PHOTO_SIZE = 384;

/**
 * Crop and shrink a photo to a square JPEG. `crop` is the square to keep, in
 * the image's own pixels. Phones apply the photo's rotation (EXIF) when they
 * draw it, so portrait shots come out the right way up.
 */
export async function squarePhoto(img: HTMLImageElement, crop: { x: number; y: number; size: number }): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PHOTO_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This phone can't edit photos.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, crop.x, crop.y, crop.size, crop.size, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't prepare the photo."))), "image/jpeg", 0.86),
  );
}
