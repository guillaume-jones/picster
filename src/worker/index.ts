import type { Room } from "./room";
import { CODE_ALPHABET, CODE_LENGTH, CODE_PATTERN, MAX_AVATAR_BYTES, MAX_PHOTO_BYTES } from "../shared/game";

export { Room } from "./room";

const COOKIE = "picster_id";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const error = (message: string, status: number) => json({ error: message }, status);
const reply = (result: object & ({ error: string; status: number } | {})) =>
  "error" in result ? error(result.error, result.status) : json(result);

const readCookie = (request: Request) =>
  request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
    .match(/^[A-Za-z0-9_-]{43}$/)?.[0] ?? null;

const randomToken = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const randomCode = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join(
    "",
  );

const readJpeg = async (request: Request, maxBytes: number) => {
  if (!(Number(request.headers.get("Content-Length")) <= maxBytes)) return null;
  const bytes = await request.arrayBuffer();
  const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  return bytes.byteLength <= maxBytes && isJpeg ? bytes : null;
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/picster\/api/, "");
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const isWebSocket = request.headers.get("Upgrade") === "websocket";

    if ((request.method !== "GET" || isWebSocket) && request.headers.get("Origin") !== url.origin)
      return error("Bad origin", 403);

    if (path === "/session" && request.method === "POST") {
      if (readCookie(request)) return json({ ok: true });
      return json({ ok: true }, 200, {
        "Set-Cookie": `${COOKIE}=${randomToken()}; Path=/picster; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Strict`,
      });
    }

    const secret = readCookie(request);
    if (!secret) return error("No session", 401);
    const rooms = ctx.exports.Room as unknown as DurableObjectNamespace<Room>;

    if (path === "/rooms" && request.method === "POST") {
      if (!(await env.CREATE_LIMITER.limit({ key: ip })).success) return error("Slow down", 429);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = randomCode();
        if (await rooms.getByName(code).create(code, secret)) return json({ code });
      }
      return error("Could not create room", 500);
    }

    const match = path.match(/^\/rooms\/([A-Z]{6})(\/.*)?$/);
    if (!match || !CODE_PATTERN.test(match[1])) return error("Not found", 404);
    const [, code, rest = ""] = match;
    const room = rooms.getByName(code);

    if (rest === "/join" && request.method === "POST") {
      if (!(await env.JOIN_LIMITER.limit({ key: ip })).success) return error("Too many attempts, wait a minute", 429);
      const body = await request.json<{ name?: unknown }>().catch(() => ({}) as { name?: unknown });
      return reply(await room.join(secret, typeof body.name === "string" ? body.name : ""));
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
      const bytes = await readJpeg(request, MAX_AVATAR_BYTES);
      return bytes ? reply(await room.setAvatar(secret, bytes)) : error("Invalid image", 400);
    }

    if (rest === "/photos" && request.method === "POST") {
      const bytes = await readJpeg(request, MAX_PHOTO_BYTES);
      const date = { y: Number(url.searchParams.get("y")), m: Number(url.searchParams.get("m")) };
      return bytes ? reply(await room.addPhoto(secret, bytes, date)) : error("Invalid image", 400);
    }

    const fileMatch = rest.match(/^\/(photos|avatars)\/([A-Za-z0-9_-]{1,32})$/);
    if (fileMatch?.[1] === "photos" && request.method === "DELETE")
      return reply(await room.deletePhoto(secret, fileMatch[2]));

    if (fileMatch && request.method === "GET") {
      const [, kind, id] = fileMatch;
      const bytes = kind === "photos" ? await room.getPhoto(secret, id) : await room.getAvatar(secret, id);
      if (!bytes) return error("Not found", 404);
      return new Response(bytes, {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, max-age=86400, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return error("Not found", 404);
  },
} satisfies ExportedHandler<Env>;
