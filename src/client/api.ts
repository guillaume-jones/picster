import exifr from "exifr/dist/lite.esm.mjs";
import { MAX_AVATAR_BYTES, MAX_PHOTO_BYTES, type YM } from "../shared/game";

export const API = "/picster/api";
const LAST_ROOM = "picster:last-room";

export const navigate = (path: string, replace = false) => {
  history[replace ? "replaceState" : "pushState"](null, "", `/picster${path}`);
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
  const response = await fetch(`${API}${path}`, { credentials: "same-origin", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(body.error ?? "Something went wrong", response.status);
  return body as T;
}

const ensureSession = () => request("/session", { method: "POST" });

export async function createRoom() {
  await ensureSession();
  const { code } = await request<{ code: string }>("/rooms", { method: "POST" });
  rememberRoom(code, "host");
  return code;
}

export async function joinRoom(code: string, name: string) {
  await ensureSession();
  await request(`/rooms/${code}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  rememberRoom(code, "player");
}

export const whoami = (code: string) => request<{ role: "host" | "player" }>(`/rooms/${code}/me`);

export const uploadAvatar = (code: string, jpeg: Blob) =>
  request(`/rooms/${code}/avatar`, { method: "PUT", body: jpeg, headers: { "Content-Type": "image/jpeg" } });

export const uploadPhoto = (code: string, jpeg: Blob, date: Required<YM>) =>
  request(`/rooms/${code}/photos?y=${date.y}&m=${date.m}`, {
    method: "POST",
    body: jpeg,
    headers: { "Content-Type": "image/jpeg" },
  });

export const deletePhoto = (code: string, id: string) => request(`/rooms/${code}/photos/${id}`, { method: "DELETE" });

export function rememberRoom(code: string, role: "host" | "player") {
  localStorage.setItem(LAST_ROOM, JSON.stringify({ code, role }));
}

export function lastRoom(): { code: string; role: "host" | "player" } | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_ROOM) ?? "null");
  } catch {
    return null;
  }
}

export const forgetRoom = () => localStorage.removeItem(LAST_ROOM);

export async function readPhotoDate(file: File): Promise<Required<YM> | null> {
  const candidates: Date[] = [];
  try {
    const tags = await exifr.parse(file);
    for (const key of ["DateTimeOriginal", "CreateDate", "DateTimeDigitized", "ModifyDate"])
      if (tags?.[key] instanceof Date) candidates.push(tags[key]);
  } catch {}
  const pickedJustNow = Date.now() - file.lastModified < 10 * 60 * 1000;
  if (file.lastModified && !pickedJustNow) candidates.push(new Date(file.lastModified));
  const oldest = candidates
    .filter((d) => !Number.isNaN(d.getTime()) && d.getFullYear() >= 1990 && d.getTime() <= Date.now())
    .sort((a, b) => a.getTime() - b.getTime())[0];
  return oldest ? { y: oldest.getFullYear(), m: oldest.getMonth() + 1 } : null;
}

export async function toJpeg(file: Blob, maxSide: number, square = false): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  const { naturalWidth: w, naturalHeight: h } = img;
  const side = Math.min(w, h);
  const [sx, sy, sw, sh] = square ? [(w - side) / 2, (h - side) / 2, side, side] : [0, 0, w, h];
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const limit = square ? MAX_AVATAR_BYTES : MAX_PHOTO_BYTES;
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= limit) return blob;
  }
  throw new Error("Couldn't shrink that image enough");
}
