import type { Room } from "./room";
import {
  API_BASE,
  BASE,
  CODE_ALPHABET,
  CODE_LENGTH,
  CODE_PATTERN,
  MAX_AVATAR_BYTES,
  MAX_PHOTO_BYTES,
  MAX_THUMB_BYTES,
  randomToken,
} from "../shared/game";

export { Room } from "./room";

const COOKIE = "picster_id";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const error = (message: string, status: number) => json({ error: message }, status);
const reply = (result: { error: string; status: number } | { ok: true } | { id: string }) =>
  "error" in result ? error(result.error, result.status) : json(result);

const readCookie = (request: Request) =>
  request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
    .match(/^[A-Za-z0-9_-]{43}$/)?.[0] ?? null;

const randomCode = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join(
    "",
  );

// An IPv6 client usually controls a whole /64, so limit by network rather than by address.
const rateLimitKey = (ip: string) => {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::").map((part) => part.split(":"));
  const zeros = Array<string>(Math.max(0, 8 - head.length - (tail?.length ?? 0))).fill("0");
  return [...head, ...zeros, ...(tail ?? [])].slice(0, 4).join(":");
};

const isJpeg = (bytes: ArrayBuffer) => {
  const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
};

const readBody = async (request: Request, maxBytes: number) => {
  const length = Number(request.headers.get("Content-Length"));
  if (!length || length > maxBytes) return null;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength <= maxBytes ? bytes : null;
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.slice(API_BASE.length);
    const clientKey = rateLimitKey(request.headers.get("CF-Connecting-IP") ?? "local");
    const isWebSocket = request.headers.get("Upgrade") === "websocket";

    if ((request.method !== "GET" || isWebSocket) && request.headers.get("Origin") !== url.origin)
      return error("Bad origin", 403);

    if (!(await env.API_LIMITER.limit({ key: clientKey })).success) return error("Slow down", 429);

    if (path === "/session" && request.method === "POST") {
      if (readCookie(request)) return json({ ok: true });
      return json({ ok: true }, 200, {
        "Set-Cookie": `${COOKIE}=${randomToken(32)}; Path=${BASE}; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Strict${import.meta.env.DEV ? "" : "; Secure"}`,
      });
    }

    const secret = readCookie(request);
    if (!secret) return error("No session", 401);
    const rooms = ctx.exports.Room as unknown as DurableObjectNamespace<Room>;

    if (path === "/rooms" && request.method === "POST") {
      if (!(await env.CREATE_LIMITER.limit({ key: clientKey })).success) return error("Slow down", 429);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = randomCode();
        if (await rooms.getByName(code).create(code, secret)) return json({ code });
      }
      return error("Could not create room", 500);
    }

    const match = path.match(/^\/rooms\/([^/]+)(\/.*)?$/);
    if (!match || !CODE_PATTERN.test(match[1])) return error("Not found", 404);
    const [, code, rest = ""] = match;
    const room = rooms.getByName(code);

    if (rest === "/join" && request.method === "POST") {
      if (!(await env.JOIN_LIMITER.limit({ key: clientKey })).success) return error("Too many attempts, wait a minute", 429);
      const body = await request.json<{ name?: unknown }>().catch(() => ({}) as { name?: unknown });
      return reply(await room.join(secret, typeof body?.name === "string" ? body.name : ""));
    }

    if (rest === "/me" && request.method === "GET") {
      const role = await room.whoami(secret);
      return role ? json({ role }) : error("Not found", 404);
    }

    if (rest === "/ws" && isWebSocket) {
      const headers = new Headers(request.headers);
      headers.set("X-Picster-Secret", secret);
      return room.fetch(new Request(request, { headers }));
    }

    if (rest === "/avatar" && request.method === "PUT") {
      const bytes = await readBody(request, MAX_AVATAR_BYTES);
      return bytes && isJpeg(bytes) ? reply(await room.setAvatar(secret, bytes)) : error("Invalid image", 400);
    }

    if (rest === "/photos" && request.method === "POST") {
      const thumbSize = Number(url.searchParams.get("thumb"));
      if (!Number.isInteger(thumbSize) || thumbSize <= 0 || thumbSize > MAX_THUMB_BYTES)
        return error("Invalid image", 400);
      const bytes = await readBody(request, thumbSize + MAX_PHOTO_BYTES);
      const thumb = bytes?.slice(0, thumbSize);
      const photo = bytes?.slice(thumbSize);
      const date = { y: Number(url.searchParams.get("y")), m: Number(url.searchParams.get("m")) };
      return thumb && photo && isJpeg(thumb) && isJpeg(photo) && photo.byteLength <= MAX_PHOTO_BYTES
        ? reply(await room.addPhoto(secret, photo, thumb, date))
        : error("Invalid image", 400);
    }

    const fileMatch = rest.match(/^\/(photos|avatars)\/([A-Za-z0-9_-]{1,32})$/);
    if (fileMatch?.[1] === "photos" && request.method === "DELETE")
      return reply(await room.deletePhoto(secret, fileMatch[2]));

    if (fileMatch && request.method === "GET") {
      const [, kind, id] = fileMatch;
      const bytes = kind === "photos" ? await room.getPhoto(secret, id, url.searchParams.has("thumb")) : await room.getAvatar(secret, id);
      if (!bytes) return error("Not found", 404);
      return new Response(bytes, {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": kind === "photos" ? "private, max-age=3600, immutable" : "private, max-age=86400, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return error("Not found", 404);
  },
} satisfies ExportedHandler<Env>;
