import { API_BASE, BASE, MAX_AVATAR_BYTES, MAX_PHOTO_BYTES, MAX_THUMB_BYTES, type YM } from "../shared/game";
import { shrink, type ShrinkOptions } from "./shrink";

const LAST_ROOM = "picster:last-room";

export const navigate = (path: string, replace = false) => {
  history[replace ? "replaceState" : "pushState"](null, "", `${BASE}${path}`);
  dispatchEvent(new PopStateEvent("popstate"));
};

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { credentials: "same-origin", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(body.error ?? "Something went wrong", response.status);
  return body as T;
}

const ensureSession = () => request("/session", { method: "POST" });

export async function createRoom() {
  await ensureSession();
  const { code } = await request<{ code: string }>("/rooms", { method: "POST" });
  localStorage.setItem(LAST_ROOM, code);
  return code;
}

export async function joinRoom(code: string, name: string) {
  await ensureSession();
  await request(`/rooms/${code}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  localStorage.setItem(LAST_ROOM, code);
}

export const whoami = (code: string) => request<{ role: "host" | "player" }>(`/rooms/${code}/me`);

export const uploadAvatar = (code: string, jpeg: Blob) =>
  request(`/rooms/${code}/avatar`, { method: "PUT", body: jpeg, headers: { "Content-Type": "image/jpeg" } });

export const uploadPhoto = (code: string, jpeg: Blob, thumb: Blob, date: Required<YM>) =>
  request(`/rooms/${code}/photos?y=${date.y}&m=${date.m}&thumb=${thumb.size}`, {
    method: "POST",
    body: new Blob([thumb, jpeg]),
    headers: { "Content-Type": "image/jpeg" },
  });

export const deletePhoto = (code: string, id: string) => request(`/rooms/${code}/photos/${id}`, { method: "DELETE" });

export const thumbUrl = (photoUrl: string) => `${photoUrl}?thumb`;

export const lastRoom = () => localStorage.getItem(LAST_ROOM);

export const forgetRoom = () => localStorage.removeItem(LAST_ROOM);

export async function readPhotoDate(file: File): Promise<Required<YM> | null> {
  const candidates: Date[] = [];
  try {
    const { default: exifr } = await import("exifr/dist/lite.esm.mjs");
    const tags = await exifr.parse(file);
    for (const key of ["DateTimeOriginal", "CreateDate", "DateTimeDigitized", "ModifyDate"])
      if (tags?.[key] instanceof Date) candidates.push(tags[key]);
  } catch {}
  const pickedJustNow = Date.now() - file.lastModified < 10 * 60 * 1000;
  if (file.lastModified && !pickedJustNow) candidates.push(new Date(file.lastModified));
  const oldest = candidates
    .filter((d) => !Number.isNaN(d.getTime()) && d.getFullYear() > 1970 && d.getTime() <= Date.now())
    .sort((a, b) => a.getTime() - b.getTime())[0];
  return oldest ? { y: oldest.getFullYear(), m: oldest.getMonth() + 1 } : null;
}

const shrinkInWorker = (file: Blob, options: ShrinkOptions) =>
  new Promise<Blob | null>((resolve) => {
    const worker = new Worker(new URL("./shrink.worker.ts", import.meta.url), { type: "module" });
    const finish = (blob: Blob | null) => {
      worker.terminate();
      resolve(blob);
    };
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish(null);
    worker.postMessage({ file, options });
  });

export async function toJpeg(file: Blob, maxSide: number, square = false): Promise<Blob> {
  const limit = square ? Math.min(MAX_AVATAR_BYTES, MAX_THUMB_BYTES) : MAX_PHOTO_BYTES;
  const options = { maxSide, square, limit };
  const fromWorker = await shrinkInWorker(file, options);
  if (fromWorker) return fromWorker;

  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  return shrink(img, img.naturalWidth, img.naturalHeight, options, (width, height) =>
    Object.assign(document.createElement("canvas"), { width, height }),
  );
}
