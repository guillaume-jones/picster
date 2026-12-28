export interface ShrinkOptions {
  maxSide: number;
  square: boolean;
  limit: number;
}

export async function shrink(
  source: CanvasImageSource,
  w: number,
  h: number,
  { maxSide, square, limit }: ShrinkOptions,
  createCanvas: (width: number, height: number) => HTMLCanvasElement | OffscreenCanvas,
) {
  const side = Math.min(w, h);
  const [sx, sy, sw, sh] = square ? [(w - side) / 2, (h - side) / 2, side, side] : [0, 0, w, h];
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const canvas = createCanvas(Math.round(sw * scale), Math.round(sh * scale));
  const context = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    const type = "image/jpeg";
    const blob =
      "convertToBlob" in canvas
        ? await canvas.convertToBlob({ type, quality })
        : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    if (blob && blob.size <= limit) return blob;
  }
  throw new Error("Couldn't shrink that image enough");
}
