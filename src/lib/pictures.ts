import { LIMITS } from "../../shared/protocol.ts";
import type { Picture } from "./content.ts";

const MAX_BYTES = LIMITS.imageBytes - 100; // encrypting adds a few
const MAX_SIDE = 1600;

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));

/**
 * Shrinks a photo until it fits. Redrawing it also drops everything hidden in the file, like where
 * and when it was taken, which matters if you're trying to be anonymous.
 */
export async function preparePicture(file: Blob): Promise<{ blob: Blob; picture: Picture }> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("That file isn't a picture this browser can open.");

  // redrawing a gif would freeze it, so small ones go through as they are
  if (file.type === "image/gif" && file.size <= MAX_BYTES) {
    return { blob: file, picture: { width: bitmap.width, height: bitmap.height, type: file.type } };
  }

  for (let side = MAX_SIDE; side >= 400; side /= 1.4) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    let blob = await toBlob(canvas, "image/webp", 0.82);
    // safari can't write webp and quietly hands back a huge png instead
    if (blob?.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", 0.82);
    if (blob && blob.size <= MAX_BYTES) {
      return { blob, picture: { width: canvas.width, height: canvas.height, type: blob.type } };
    }
  }
  throw new Error("That picture is too big, even after shrinking it.");
}
