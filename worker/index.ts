import { LIFETIMES, LIMITS, LOBBY } from "../shared/protocol.ts";
import { Room } from "./room.ts";

export { Room };

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  CREATE_LIMIT: RateLimit;
  CONNECT_LIMIT: RateLimit;
  UPLOAD_LIMIT: RateLimit;
  ADMIN_KEY?: string;
}

// no 0/o, 1/l/i, so an id survives being read out loud
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const ROOM_PATH = /^\/api\/rooms\/([a-z0-9]{1,20})\/(socket|images)(?:\/([\w-]{1,40}))?$/;

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });
const fail = (error: string, status: number) => json({ error }, status);

function randomId(length: number) {
  // 31 letters don't divide 256 evenly, so throw away the bytes that would favour the first few
  const out: string[] = [];
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < 248 && out.length < length) out.push(ALPHABET[byte % ALPHABET.length]);
    }
  }
  return out.join("");
}

const roomStub = (env: Env, id: string) => env.ROOMS.get(env.ROOMS.idFromName(id));

async function createRoom(request: Request, env: Env) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const { name, ttl, secret } = body ?? {};
  if (typeof name !== "string" || !name || name.length > LIMITS.roomName) return fail("That room name is too long.", 400);
  if (!LIFETIMES.includes(ttl as (typeof LIFETIMES)[number])) return fail("Pick how long messages last.", 400);
  if (typeof secret !== "string" || secret.length < 16 || secret.length > 100) return fail("Missing identity.", 400);

  const id = randomId(12);
  const made = await roomStub(env, id).create({ id, name, ttl: ttl as number, secret });
  return made ? json({ id }, 201) : fail("Couldn't make the room, try again.", 500);
}

async function images(request: Request, env: Env, roomId: string, imageId: string | undefined, ip: string) {
  const room = roomStub(env, roomId);

  if (request.method === "GET" && imageId) {
    const image = await room.readImage(imageId);
    if (!image) return fail("That picture is gone.", 404);
    return new Response(image.data, {
      headers: {
        // always bytes, never something a browser would render or run. the page decrypts it itself
        "content-type": "application/octet-stream",
        "x-content-type-options": "nosniff",
        "cache-control": `private, max-age=${image.maxAge}, immutable`,
      },
    });
  }

  if (request.method === "POST" && !imageId) {
    if (!(await env.UPLOAD_LIMIT.limit({ key: ip })).success) return fail("Too many pictures at once, wait a minute.", 429);
    const secret = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    if (Number(request.headers.get("content-length")) > LIMITS.imageBytes) return fail("That picture is too big.", 413);
    const data = await request.arrayBuffer();
    if (!data.byteLength || data.byteLength > LIMITS.imageBytes) return fail("That picture is too big.", 413);
    const saved = await room.saveImage(secret, data);
    return saved.id ? json({ id: saved.id }, 201) : fail(saved.error, saved.status);
  }

  return fail("Not found.", 404);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const ip = request.headers.get("cf-connecting-ip") ?? "local";

    if (pathname === "/api/rooms" && request.method === "POST") {
      if (!(await env.CREATE_LIMIT.limit({ key: ip })).success) return fail("Too many new rooms, wait a minute.", 429);
      return createRoom(request, env);
    }

    if (pathname === "/api/lobby" && request.method === "GET") {
      return json({ people: await roomStub(env, LOBBY).headcount() });
    }

    const match = pathname.match(ROOM_PATH);
    if (!match) return fail("Not found.", 404);
    const [, roomId, what, rest] = match;

    if (what === "images") return images(request, env, roomId, rest, ip);

    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return fail("Expected a WebSocket.", 426);
    if (!(await env.CONNECT_LIMIT.limit({ key: ip })).success) return fail("Too many connections, wait a minute.", 429);
    return roomStub(env, roomId).fetch(request);
  },
} satisfies ExportedHandler<Env>;
