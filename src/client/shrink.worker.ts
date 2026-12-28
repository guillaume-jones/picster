import { shrink, type ShrinkOptions } from "./shrink";

onmessage = async ({ data }: MessageEvent<{ file: Blob; options: ShrinkOptions }>) => {
  try {
    const bitmap = await createImageBitmap(data.file, { imageOrientation: "from-image" });
    const createCanvas = (width: number, height: number) => new OffscreenCanvas(width, height);
    postMessage(await shrink(bitmap, bitmap.width, bitmap.height, data.options, createCanvas));
  } catch {
    postMessage(null);
  }
};
