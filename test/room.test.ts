import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CLOSED, LIMITS, LOBBY, ROOM_IDLE, type ClientFrame, type ServerFrame } from "../shared/protocol.ts";
import type { Env } from "../worker/index.ts";
import type { Room } from "../worker/room.ts";

const bindings = env as unknown as Env;
const app = (exports as unknown as { default: Fetcher }).default;
const HOUR = 3600;

type Of<T extends ServerFrame["t"]> = Extract<ServerFrame, { t: T }>;

const secretFor = (name: string) => `${name}-secret-that-is-long-enough`;
const stub = (id: string) => bindings.ROOMS.get(bindings.ROOMS.idFromName(id));

/** A pretend browser: connects, remembers every frame, and lets a test wait for the next one it cares about. */
class Client {
  frames: ServerFrame[] = [];
  closed: Promise<number>;
  private waiting: { test: (frame: ServerFrame) => boolean; done: (frame: ServerFrame) => void }[] = [];

  constructor(private ws: WebSocket) {
    ws.accept();
    ws.addEventListener("message", (event) => {
      const frame = JSON.parse(event.data as string) as ServerFrame;
      const index = this.waiting.findIndex((waiter) => waiter.test(frame));
      if (index >= 0) this.waiting.splice(index, 1)[0].done(frame);
      else this.frames.push(frame);
    });
    this.closed = new Promise((resolve) => ws.addEventListener("close", (event) => resolve(event.code)));
  }

  send(frame: ClientFrame) {
    this.ws.send(JSON.stringify(frame));
  }

  next<T extends ServerFrame["t"]>(type: T): Promise<Of<T>> {
    const index = this.frames.findIndex((frame) => frame.t === type);
    if (index >= 0) return Promise.resolve(this.frames.splice(index, 1)[0] as Of<T>);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`never got "${type}"`)), 2000);
      this.waiting.push({
        test: (frame) => frame.t === type,
        done: (frame) => {
          clearTimeout(timer);
          resolve(frame as Of<T>);
        },
      });
    });
  }

  async say(body: string, extra: Partial<Extract<ClientFrame, { t: "send" }>> = {}) {
    this.send({ t: "send", nonce: crypto.randomUUID(), kind: "text", body, ...extra });
    return (await this.next("message")).message;
  }

  /** Everything sent before this has been handled once it resolves. */
  async settle() {
    this.send({ t: "history", before: 0 });
    await this.next("history");
  }

  close() {
    this.ws.close(1000);
  }
}

async function makeRoom(owner = "owner", ttl = HOUR) {
  const response = await app.fetch("https://whoami.test/api/rooms", {
    method: "POST",
    headers: { "cf-connecting-ip": crypto.randomUUID() }, // so tests don't use up each other's rate limit
    body: JSON.stringify({ name: "sealed-name", ttl, secret: secretFor(owner) }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function open(room: string) {
  const response = await app.fetch(`https://whoami.test/api/rooms/${room}/socket`, { headers: { upgrade: "websocket" } });
  expect(response.status).toBe(101);
  return new Client(response.webSocket!);
}

async function join(room: string, name: string, extra: Partial<Extract<ClientFrame, { t: "hello" }>> = {}) {
  const client = await open(room);
  client.send({ t: "hello", secret: secretFor(name), profile: `profile-${name}`, here: true, ...extra });
  return Object.assign(client, { welcome: await client.next("welcome") });
}

const upload = (room: string, name: string, bytes: Uint8Array) =>
  app.fetch(`https://whoami.test/api/rooms/${room}/images`, {
    method: "POST",
    headers: { authorization: `Bearer ${secretFor(name)}` },
    body: bytes,
  });

/** Make every message and picture in a room look older than it is. */
const age = (room: string, seconds: number) =>
  runInDurableObject(stub(room), (_: Room, state) => {
    state.storage.sql.exec("UPDATE messages SET at = at - ?", seconds * 1000);
    state.storage.sql.exec("UPDATE images SET at = at - ?", seconds * 1000);
  });

describe("getting in", () => {
  it("lets people into a room that exists and turns them away from one that doesn't", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    expect(ana.welcome.room).toMatchObject({ id: room, kind: "private", name: "sealed-name", ttl: HOUR, locked: false });

    const lost = await open("nosuchroom22");
    lost.send({ t: "hello", secret: secretFor("ana"), profile: "x", here: true });
    expect(await lost.closed).toBe(CLOSED.noRoom);
  });

  it("hangs up on anyone who doesn't say hello first", async () => {
    const client = await open(await makeRoom());
    client.send({ t: "typing", on: true });
    expect(await client.closed).toBe(CLOSED.badHello);
  });

  it("gives the same person a different id in every room", async () => {
    const [one, two] = [await makeRoom(), await makeRoom()];
    const first = await join(one, "ana");
    const again = await join(one, "ana");
    const elsewhere = await join(two, "ana");
    expect(again.welcome.you).toBe(first.welcome.you);
    expect(elsewhere.welcome.you).not.toBe(first.welcome.you);
  });

  it("checks what a new room asks for", async () => {
    const post = (body: unknown) => app.fetch("https://whoami.test/api/rooms", { method: "POST", body: JSON.stringify(body) });
    const good = { name: "n", ttl: HOUR, secret: secretFor("ana") };
    expect((await post({ ...good, ttl: 5 })).status).toBe(400);
    expect((await post({ ...good, name: "n".repeat(LIMITS.roomName + 1) })).status).toBe(400);
    expect((await post({ ...good, secret: "short" })).status).toBe(400);
    expect((await app.fetch("https://whoami.test/api/rooms", { method: "POST", body: "nope" })).status).toBe(400);
  });

  it("stops one address from making endless rooms", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 16; i++) {
      const response = await app.fetch("https://whoami.test/api/rooms", {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.9" },
        body: "{}",
      });
      statuses.push(response.status);
    }
    expect(statuses.at(0)).toBe(400);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("messages", () => {
  it("reach everyone, and are there for people who show up later", async () => {
    const room = await makeRoom();
    const [ana, ben] = [await join(room, "ana"), await join(room, "ben")];
    const sent = await ana.say("hello");
    expect((await ben.next("message")).message).toEqual(sent);

    const late = await join(room, "cat");
    expect(late.welcome.messages).toEqual([sent]);
    expect(late.welcome.profiles[ana.welcome.you]).toBe("profile-ana");
  });

  it("can be replied to, edited and deleted, but only by whoever wrote them", async () => {
    const room = await makeRoom();
    const [ana, ben] = [await join(room, "ana"), await join(room, "ben")];
    const { seq } = await ana.say("frist");
    expect((await ana.say("a reply", { replyTo: seq })).replyTo).toBe(seq);

    ben.send({ t: "edit", seq, body: "hacked" });
    ben.send({ t: "delete", seq });
    await ben.settle();
    expect((await join(room, "cat")).welcome.messages[0].body).toBe("frist");

    ana.send({ t: "edit", seq, body: "first" });
    expect(await ben.next("patch")).toMatchObject({ seq, patch: { body: "first", edited: true } });
    ana.send({ t: "delete", seq });
    expect(await ben.next("gone")).toEqual({ t: "gone", seqs: [seq] });
    expect((await join(room, "dan")).welcome.messages[0]).toMatchObject({ kind: "gone", body: "" });
  });

  it("take reactions, and take them back", async () => {
    const ana = await join(await makeRoom(), "ana");
    const { seq } = await ana.say("hi");
    ana.send({ t: "react", seq, emoji: "👀" });
    expect((await ana.next("patch")).patch.reactions).toEqual({ "👀": [ana.welcome.you] });
    ana.send({ t: "react", seq, emoji: "👀" });
    expect((await ana.next("patch")).patch.reactions).toEqual({});

    ana.send({ t: "react", seq, emoji: "<b>not an emoji</b>" });
    await ana.settle();
    expect(ana.frames.filter((frame) => frame.t === "patch")).toEqual([]);
  });

  it("count one poll vote per person", async () => {
    const room = await makeRoom();
    const [ana, ben] = [await join(room, "ana"), await join(room, "ben")];
    const { seq } = await ana.say("pizza or tacos", { kind: "poll" });
    ana.send({ t: "vote", seq, choice: 0 });
    ana.send({ t: "vote", seq, choice: 1 });
    await ana.settle();
    ben.send({ t: "vote", seq, choice: 1 });
    ben.send({ t: "vote", seq, choice: 99 });
    await ben.settle();
    expect((await join(room, "cat")).welcome.messages[0].votes).toEqual({ [ana.welcome.you]: 1, [ben.welcome.you]: 1 });
  });

  it("aren't doubled when a dropped connection sends them again", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    const sent = await ana.say("once", { nonce: "same" });
    const back = await join(room, "ana");
    expect(await back.say("once", { nonce: "same", retry: true })).toEqual(sent);
    expect((await join(room, "ben")).welcome.messages).toHaveLength(1);
  });

  it("load a page at a time", async () => {
    const room = await makeRoom();
    await join(room, "ana").then((ana) => ana.say("first"));
    await runInDurableObject(stub(room), (_: Room, state) => {
      for (let seq = 2; seq <= LIMITS.page + 5; seq++) {
        state.storage.sql.exec(
          "INSERT INTO messages (seq, uid, at, kind, body, nonce) VALUES (?, 'someone', ?, 'text', ?, ?)",
          seq, Date.now(), `message ${seq}`, `n${seq}`,
        );
      }
    });
    const ben = await join(room, "ben");
    expect(ben.welcome.messages).toHaveLength(LIMITS.page);
    expect(ben.welcome.more).toBe(true);
    ben.send({ t: "history", before: ben.welcome.messages[0].seq });
    const older = await ben.next("history");
    expect(older.messages.map((message) => message.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(older.more).toBe(false);
  });

  it("get stopped when someone floods the room", async () => {
    const ana = await join(await makeRoom(), "ana");
    for (let i = 0; i < 12; i++) ana.send({ t: "send", nonce: `n${i}`, kind: "text", body: "spam" });
    expect(await ana.next("error")).toMatchObject({ text: "Slow down a second.", nonce: "n8" });
  });
});

describe("vanishing", () => {
  it("hides messages the moment they're too old, then really deletes them", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    const { seq } = await ana.say("secret");
    await age(room, HOUR + 1);
    expect((await join(room, "ben")).welcome.messages).toEqual([]);

    expect(await runDurableObjectAlarm(stub(room))).toBe(true);
    expect(await ana.next("expired")).toEqual({ t: "expired", through: seq });
    const left = await runInDurableObject(stub(room), (_: Room, state) =>
      state.storage.sql.exec("SELECT COUNT(*) AS n FROM messages").one().n);
    expect(left).toBe(0);
  });

  it("never reuses a message number, even after everything is gone and the room restarts", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    await ana.say("one");
    const { seq } = await ana.say("two");
    await age(room, HOUR + 1);
    await runDurableObjectAlarm(stub(room));
    await evictDurableObject(stub(room));
    expect((await ana.say("three")).seq).toBe(seq + 1);
  });

  it("deletes a room nobody has used in a month", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    await runInDurableObject(stub(room), async (instance: Room, state) => {
      const meta = state.storage.kv.get<{ lastActive: number }>("meta")!;
      (instance as unknown as { meta: unknown }).meta = { ...meta, lastActive: Date.now() - ROOM_IDLE * 1000 - 1 };
    });
    await runDurableObjectAlarm(stub(room));
    expect(await ana.closed).toBe(CLOSED.noRoom);
  });
});

describe("sleeping", () => {
  it("keeps connections and who's who when the room gets put to sleep", async () => {
    const room = await makeRoom();
    const [ana, ben] = [await join(room, "ana"), await join(room, "ben")];
    await evictDurableObject(stub(room));
    expect(await ana.say("still here?")).toMatchObject({ uid: ana.welcome.you });
    expect((await ben.next("message")).message.body).toBe("still here?");
  });
});

describe("people", () => {
  it("shows who's in, who's looking away and how far they've read", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    const ben = await join(room, "ben");
    const uid = ben.welcome.you;
    expect(await ana.next("joined")).toEqual({ t: "joined", person: { uid, here: true, read: 0 }, profile: "profile-ben" });

    const { seq } = await ana.say("hi");
    ben.send({ t: "read", seq });
    expect(await ana.next("person")).toEqual({ t: "person", person: { uid, here: true, read: seq } });
    ben.send({ t: "here", here: false });
    expect(await ana.next("person")).toEqual({ t: "person", person: { uid, here: false, read: seq } });
    ben.close();
    expect(await ana.next("left")).toEqual({ t: "left", uid });
  });

  it("copes with someone changing status on their way out", async () => {
    const room = await makeRoom();
    const [ana, ben] = [await join(room, "ana"), await join(room, "ben")];
    ben.send({ t: "here", here: false });
    ben.close();
    await ana.next("left");
    for (const frame of ana.frames) if (frame.t === "person") expect(frame.person?.uid).toBe(ben.welcome.you);
  });

  it("counts two tabs as one person", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    const [tab, other] = [await join(room, "ben"), await join(room, "ben")];
    expect(other.welcome.people).toHaveLength(2);
    tab.close();
    await other.settle();
    expect((await join(room, "ana")).welcome.people).toHaveLength(2);
    expect(ana.frames.some((frame) => frame.t === "left")).toBe(false);
  });
});

describe("running a room", () => {
  it("lets the owner remove someone for good, along with what they wrote", async () => {
    const room = await makeRoom();
    const [owner, ben] = [await join(room, "owner"), await join(room, "ben")];
    const { seq } = await ben.say("something awful");

    ben.send({ t: "kick", uid: owner.welcome.you, wipe: true });
    await ben.settle();
    owner.send({ t: "kick", uid: ben.welcome.you, wipe: true });
    expect(await owner.next("gone")).toEqual({ t: "gone", seqs: [seq] });
    expect(await ben.closed).toBe(CLOSED.removed);

    const back = await open(room);
    back.send({ t: "hello", secret: secretFor("ben"), profile: "x", here: true });
    expect(await back.closed).toBe(CLOSED.removed);
  });

  it("keeps new people out of a locked room but lets everyone else back in", async () => {
    const room = await makeRoom();
    const [owner, ben] = [await join(room, "owner"), await join(room, "ben")];
    ben.send({ t: "lock", locked: true });
    await ben.settle();
    owner.send({ t: "lock", locked: true });
    expect(await ben.next("locked")).toEqual({ t: "locked", locked: true });

    const stranger = await open(room);
    stranger.send({ t: "hello", secret: secretFor("eve"), profile: "x", here: true });
    expect(await stranger.closed).toBe(CLOSED.locked);
    expect((await join(room, "ben")).welcome.room.locked).toBe(true);
  });

  it("lets only the owner delete the whole room", async () => {
    const room = await makeRoom();
    const [owner, ben] = [await join(room, "owner"), await join(room, "ben")];
    ben.send({ t: "end" });
    await ben.settle();
    owner.send({ t: "end" });
    expect(await ben.closed).toBe(CLOSED.noRoom);
  });

  it("gives the lobby an admin through the key and nothing else", async () => {
    const [eve, sai] = [await join(LOBBY, "eve"), await join(LOBBY, "sai")];
    const { seq } = await eve.say("spam");
    sai.send({ t: "admin", key: "a wrong guess" });
    expect(await sai.next("admin")).toEqual({ t: "admin", ok: false });
    sai.send({ t: "delete", seq });
    await sai.settle();
    expect(eve.frames.some((frame) => frame.t === "gone")).toBe(false);

    sai.send({ t: "admin", key: "test-admin-key" });
    expect(await sai.next("admin")).toEqual({ t: "admin", ok: true });
    sai.send({ t: "delete", seq });
    expect(await eve.next("gone")).toEqual({ t: "gone", seqs: [seq] });
  });
});

describe("pictures", () => {
  const bytes = crypto.getRandomValues(new Uint8Array(5000));

  it("come back exactly as they went up, and die with their message", async () => {
    const room = await makeRoom();
    const ana = await join(room, "ana");
    const { id } = (await (await upload(room, "ana", bytes)).json()) as { id: string };
    const { seq } = await ana.say("look", { kind: "image", image: id });

    const url = `https://whoami.test/api/rooms/${room}/images/${id}`;
    const response = await app.fetch(url);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);

    ana.send({ t: "delete", seq });
    await ana.next("gone");
    expect((await app.fetch(url)).status).toBe(404);
  });

  it("are refused in the lobby, from strangers and when they're huge", async () => {
    const room = await makeRoom();
    await join(room, "ana");
    await join(LOBBY, "ana");
    expect((await upload(LOBBY, "ana", bytes)).status).toBe(403);
    expect((await upload(room, "stranger", bytes)).status).toBe(403);
    expect((await upload(room, "ana", new Uint8Array(LIMITS.imageBytes + 1))).status).toBe(413);
  });

  it("can't be claimed by someone who didn't upload them", async () => {
    const room = await makeRoom();
    const [, ben] = [await join(room, "ana"), await join(room, "ben")];
    const { id } = (await (await upload(room, "ana", bytes)).json()) as { id: string };
    ben.send({ t: "send", nonce: "n", kind: "image", body: "mine", image: id });
    expect(await ben.next("error")).toMatchObject({ nonce: "n" });
  });
});
