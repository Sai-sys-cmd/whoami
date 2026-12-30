import { DurableObject } from "cloudflare:workers";
import {
  CLOSED,
  LIFETIMES,
  LIMITS,
  LOBBY,
  ROOM_IDLE,
  type ClientFrame,
  type MessageKind,
  type MessagePatch,
  type Page,
  type RoomKind,
  type ServerFrame,
  type WireMessage,
  type WirePerson,
} from "../shared/protocol.ts";
import type { Env } from "./index.ts";

interface Meta {
  id: string;
  kind: RoomKind;
  name: string;
  ttl: number;
  owner: string | null;
  locked: boolean;
  lastActive: number;
  /** highest message number ever used, so numbers aren't reused once old messages expire */
  seq: number;
}

/** What we know about one connection. Stored on the socket, so it survives the room going to sleep. */
interface Seat extends WirePerson {
  admin: boolean;
}

type Row = {
  seq: number;
  uid: string;
  at: number;
  kind: MessageKind;
  body: string;
  reply_to: number | null;
  image: string | null;
  edited: number;
  reactions: string;
  votes: string;
  nonce: string;
};

type Frame<T extends ClientFrame["t"]> = Extract<ClientFrame, { t: T }>;

const EMOJI = /^\p{RGI_Emoji}$/v;
const isSeq = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

async function digest(text: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** One chat room: its messages, its pictures and everyone connected to it. */
export class Room extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private meta: Meta | undefined;
  private lastSeq = 0;
  private buckets = new WeakMap<WebSocket, { chat: number; other: number; at: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.meta = ctx.storage.kv.get<Meta>("meta");
    if (this.meta) {
      const top = this.sql.exec<{ top: number | null }>("SELECT MAX(seq) AS top FROM messages").one().top;
      this.lastSeq = Math.max(this.meta.seq, top ?? 0);
    }
    // answered without waking the room up, so an idle chat costs nothing
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // --- called by the Worker ---

  async create(room: { id: string; name: string; ttl: number; secret: string }) {
    if (this.meta) return false;
    const owner = await this.uidFor(room.secret, room.id);
    this.setUp({ id: room.id, kind: "private", name: room.name, ttl: room.ttl, owner });
    this.sql.exec("INSERT INTO members (uid, profile) VALUES (?, '')", owner);
    await this.ctx.storage.setAlarm(Date.now() + ROOM_IDLE * 1000);
    return true;
  }

  headcount() {
    return this.people().length;
  }

  async saveImage(secret: string, data: ArrayBuffer): Promise<{ id?: string; error: string; status: number }> {
    if (!this.meta) return { error: "That room doesn't exist.", status: 404 };
    // strangers posting pictures in public under your domain is a bad time, so the lobby is text only
    if (this.meta.kind === "public") return { error: "Pictures only work in private rooms.", status: 403 };
    const uid = await this.uidFor(secret, this.meta.id);
    const member = this.member(uid);
    if (!member || member.banned) return { error: "You're not in this room.", status: 403 };

    const used = this.sql.exec<{ used: number }>("SELECT COALESCE(SUM(size), 0) AS used FROM images").one().used;
    if (used + data.byteLength > LIMITS.imageBytesPerRoom) {
      return { error: "This room is full of pictures. Space frees up as old messages vanish.", status: 507 };
    }
    const id = base64url(crypto.getRandomValues(new Uint8Array(16)));
    this.sql.exec("INSERT INTO images (id, uid, at, size, data) VALUES (?, ?, ?, ?, ?)", id, uid, Date.now(), data.byteLength, data);
    return { id, error: "", status: 201 };
  }

  readImage(id: string) {
    if (!this.meta) return null;
    const row = this.sql.exec<{ at: number; data: ArrayBuffer }>("SELECT at, data FROM images WHERE id = ?", id).toArray()[0];
    const left = row ? Math.floor((row.at - this.cutoff()) / 1000) : 0;
    return left > 0 ? { data: row.data, maxAge: left } : null;
  }

  async fetch() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- sockets ---

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > LIMITS.frame) return ws.close(1009, "Too big");
    let frame: ClientFrame;
    try {
      frame = JSON.parse(raw);
    } catch {
      return ws.close(1007, "Not JSON");
    }
    if (!frame || typeof frame !== "object") return ws.close(1007, "Not a frame");

    const seat = this.seat(ws);
    if (!seat) {
      if (frame.t === "hello") return this.hello(ws, frame);
      return ws.close(CLOSED.badHello, "Say hello first");
    }
    if (!this.allowed(ws, frame.t)) {
      const nonce = frame.t === "send" ? String(frame.nonce).slice(0, 40) : undefined;
      return this.tell(ws, { t: "error", text: "Slow down a second.", nonce });
    }

    switch (frame.t) {
      case "send":
        return this.send(ws, seat, frame);
      case "edit":
        return this.edit(seat, frame);
      case "delete":
        return this.remove(seat, frame.seq);
      case "react":
        return this.react(ws, seat, frame);
      case "vote":
        return this.vote(seat, frame);
      case "typing":
        return this.broadcast({ t: "typing", uid: seat.uid, on: frame.on === true }, seat.uid);
      case "read":
        if (isSeq(frame.seq) && frame.seq > seat.read && frame.seq <= this.lastSeq) this.move(ws, seat, { read: frame.seq });
        return;
      case "here":
        return this.move(ws, seat, { here: frame.here === true });
      case "profile":
        if (isText(frame.profile, LIMITS.profile) && this.saveProfile(seat.uid, frame.profile)) {
          this.broadcast({ t: "profile", uid: seat.uid, profile: frame.profile });
        }
        return;
      case "history":
        if (isSeq(frame.before)) this.tell(ws, { t: "history", ...this.page(frame.before) });
        return;
      case "admin": {
        const admin = await this.isAdmin(frame.key);
        if (admin) ws.serializeAttachment({ ...seat, admin });
        return this.tell(ws, { t: "admin", ok: admin });
      }
      case "lock":
        if (!this.canModerate(seat) || this.meta?.kind !== "private") return;
        this.saveMeta({ locked: frame.locked === true });
        return this.broadcast({ t: "locked", locked: frame.locked === true });
      case "kick":
        return this.kick(seat, frame);
      case "end":
        if (seat.uid === this.meta?.owner) await this.destroy();
        return;
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    this.leave(ws);
    // say goodbye back, or the browser waits 10 seconds for it. only shows up on the live servers.
    // 1004, 1005, 1006 and 1015 mean "no real code", so they can't be sent
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code);
    else ws.close();
  }

  async webSocketError(ws: WebSocket) {
    this.leave(ws);
  }

  private async hello(ws: WebSocket, frame: Frame<"hello">) {
    if (!isText(frame.secret, 100) || frame.secret.length < 16 || !isText(frame.profile, LIMITS.profile)) {
      return ws.close(CLOSED.badHello, "Bad hello");
    }
    if (!this.meta) {
      // the name is how we know this is the lobby: a private room only exists once someone creates it
      if (!this.ctx.id.equals(this.env.ROOMS.idFromName(LOBBY))) return ws.close(CLOSED.noRoom, "No such room");
      this.setUp({ id: LOBBY, kind: "public", name: JSON.stringify("Lobby"), ttl: LIFETIMES[1], owner: null });
    }
    const meta = this.meta!;
    const uid = await this.uidFor(frame.secret, meta.id);
    const admin = await this.isAdmin(frame.adminKey);

    const member = this.member(uid);
    if (member?.banned) return ws.close(CLOSED.removed, "Removed");
    if (meta.locked && !member && !admin) return ws.close(CLOSED.locked, "Locked");

    const before = this.people();
    const already = before.find((person) => person.uid === uid);
    if (!already && before.length >= LIMITS.peoplePerRoom) return ws.close(CLOSED.full, "Full");

    const changed = this.saveProfile(uid, frame.profile);
    const seat: Seat = { uid, here: frame.here === true, read: already?.read ?? 0, admin };
    ws.serializeAttachment(seat);

    const person = this.person(uid)!;
    if (!already) this.broadcast({ t: "joined", person, profile: frame.profile }, uid);
    else {
      if (changed) this.broadcast({ t: "profile", uid, profile: frame.profile }, uid);
      if (person.here !== already.here) this.broadcast({ t: "person", person }, uid);
    }

    const people = this.people();
    const page = this.page(Number.MAX_SAFE_INTEGER);
    this.addProfiles(page.profiles, people.map((p) => p.uid));
    const { id, kind, name, ttl, owner, locked } = meta;
    this.tell(ws, { t: "welcome", you: uid, admin, room: { id, kind, name, ttl, owner, locked }, people, now: Date.now(), ...page });
  }

  private async send(ws: WebSocket, seat: Seat, frame: Frame<"send">) {
    const { kind, body, nonce } = frame;
    if (!isText(nonce, 40) || !isText(body, LIMITS.body) || !["text", "image", "poll"].includes(kind)) return;

    if (frame.retry) {
      // the connection dropped before the sender heard back. if it did arrive, just say so again
      const twin = this.sql
        .exec<Row>("SELECT * FROM messages WHERE seq > ? AND uid = ? AND nonce = ?", this.lastSeq - 200, seat.uid, nonce)
        .toArray()[0];
      if (twin) return this.tell(ws, { t: "message", message: this.toWire(twin) });
    }

    let image: string | null = null;
    if (kind === "image") {
      const mine = isText(frame.image, 40)
        && this.sql.exec("SELECT 1 FROM images WHERE id = ? AND uid = ?", frame.image, seat.uid).toArray().length;
      if (!mine) return this.tell(ws, { t: "error", text: "That picture didn't upload. Try again.", nonce });
      image = frame.image!;
    }

    const first = this.sql.exec("SELECT 1 FROM messages LIMIT 1").toArray().length === 0;
    const message: WireMessage = {
      seq: ++this.lastSeq,
      uid: seat.uid,
      at: Date.now(),
      kind,
      body,
      replyTo: isSeq(frame.replyTo) ? frame.replyTo : null,
      image,
      edited: false,
      reactions: {},
      votes: {},
      nonce,
    };
    this.sql.exec(
      "INSERT INTO messages (seq, uid, at, kind, body, reply_to, image, nonce) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      message.seq, message.uid, message.at, kind, body, message.replyTo, image, nonce,
    );
    if (message.seq > LIMITS.messagesPerRoom) {
      const through = message.seq - LIMITS.messagesPerRoom;
      this.sql.exec("DELETE FROM images WHERE id IN (SELECT image FROM messages WHERE seq <= ? AND image IS NOT NULL)", through);
      this.sql.exec("DELETE FROM messages WHERE seq <= ?", through);
    }
    this.move(ws, seat, { read: message.seq }, true);
    this.broadcast({ t: "message", message });
    if (first) await this.ctx.storage.setAlarm(message.at + this.meta!.ttl * 1000);
  }

  private edit(seat: Seat, frame: Frame<"edit">) {
    const row = this.row(frame.seq);
    if (row?.uid !== seat.uid || (row.kind !== "text" && row.kind !== "image") || !isText(frame.body, LIMITS.body)) return;
    this.sql.exec("UPDATE messages SET body = ?, edited = 1 WHERE seq = ?", frame.body, row.seq);
    this.patch(row.seq, { body: frame.body, edited: true });
  }

  private remove(seat: Seat, seq: number) {
    const row = this.row(seq);
    if (!row || (row.uid !== seat.uid && !this.canModerate(seat))) return;
    this.wipe([row]);
  }

  private react(ws: WebSocket, seat: Seat, frame: Frame<"react">) {
    const row = this.row(frame.seq);
    if (!row || typeof frame.emoji !== "string" || !EMOJI.test(frame.emoji)) return;
    const reactions: Record<string, string[]> = JSON.parse(row.reactions);
    const who = reactions[frame.emoji] ?? [];
    if (who.includes(seat.uid)) {
      reactions[frame.emoji] = who.filter((uid) => uid !== seat.uid);
      if (!reactions[frame.emoji].length) delete reactions[frame.emoji];
    } else {
      if (!who.length && Object.keys(reactions).length >= LIMITS.emojiPerMessage) {
        return this.tell(ws, { t: "error", text: "That message has enough different reactions." });
      }
      reactions[frame.emoji] = [...who, seat.uid];
    }
    this.sql.exec("UPDATE messages SET reactions = ? WHERE seq = ?", JSON.stringify(reactions), row.seq);
    this.patch(row.seq, { reactions });
  }

  private vote(seat: Seat, frame: Frame<"vote">) {
    const row = this.row(frame.seq);
    if (row?.kind !== "poll") return;
    const votes: Record<string, number> = JSON.parse(row.votes);
    if (frame.choice === null) delete votes[seat.uid];
    else if (isSeq(frame.choice) && frame.choice < LIMITS.pollOptions) votes[seat.uid] = frame.choice;
    else return;
    this.sql.exec("UPDATE messages SET votes = ? WHERE seq = ?", JSON.stringify(votes), row.seq);
    this.patch(row.seq, { votes });
  }

  private kick(seat: Seat, frame: Frame<"kick">) {
    if (!this.canModerate(seat) || !isText(frame.uid, 40) || frame.uid === seat.uid || frame.uid === this.meta?.owner) return;
    this.sql.exec("UPDATE members SET banned = 1 WHERE uid = ?", frame.uid);
    if (frame.wipe) this.wipe(this.sql.exec<Row>("SELECT * FROM messages WHERE uid = ? AND kind != 'gone'", frame.uid).toArray());
    for (const ws of this.ctx.getWebSockets()) {
      if (this.seat(ws)?.uid === frame.uid) {
        ws.serializeAttachment(null);
        ws.close(CLOSED.removed, "Removed");
      }
    }
    this.broadcast({ t: "left", uid: frame.uid });
  }

  private leave(ws: WebSocket) {
    const seat = this.seat(ws);
    if (!seat) return;
    ws.serializeAttachment(null);
    const person = this.person(seat.uid);
    // still connected in another tab? then they haven't left
    if (!person) this.broadcast({ t: "left", uid: seat.uid });
    else if (person.here !== seat.here) this.broadcast({ t: "person", person });
  }

  // --- cleaning up ---

  async alarm() {
    if (!this.meta) return;
    const now = Date.now();
    const cutoff = this.cutoff();
    const old = this.sql
      .exec<{ seq: number | null; at: number | null }>("SELECT MAX(seq) AS seq, MAX(at) AS at FROM messages WHERE at <= ?", cutoff)
      .one();
    if (old.seq !== null) {
      this.saveMeta({ lastActive: Math.max(this.meta.lastActive, old.at!), seq: this.lastSeq });
      this.sql.exec("DELETE FROM messages WHERE seq <= ?", old.seq);
      this.broadcast({ t: "expired", through: old.seq });
    }
    this.sql.exec("DELETE FROM images WHERE at <= ?", cutoff);

    const next = this.sql.exec<{ at: number }>("SELECT at FROM messages ORDER BY seq LIMIT 1").toArray()[0];
    if (next) {
      // at most one cleanup a minute. expired messages are already hidden from everyone by then
      return this.ctx.storage.setAlarm(Math.max(next.at + this.meta.ttl * 1000, now + 60_000));
    }
    if (this.meta.kind === "public") return;
    const deadline = this.meta.lastActive + ROOM_IDLE * 1000;
    if (deadline <= now) return this.destroy();
    return this.ctx.storage.setAlarm(deadline);
  }

  private async destroy() {
    this.meta = undefined;
    this.lastSeq = 0;
    for (const ws of this.ctx.getWebSockets()) {
      ws.serializeAttachment(null);
      ws.close(CLOSED.noRoom, "Room deleted");
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** Blank out messages but keep their numbers, so replies can say "deleted" and nothing gets reused. */
  private wipe(rows: Row[]) {
    if (!rows.length) return;
    for (const row of rows) {
      if (row.image) this.sql.exec("DELETE FROM images WHERE id = ?", row.image);
      this.sql.exec(
        "UPDATE messages SET kind = 'gone', body = '', image = NULL, reactions = '{}', votes = '{}' WHERE seq = ?",
        row.seq,
      );
    }
    this.broadcast({ t: "gone", seqs: rows.map((row) => row.seq) });
  }

  // --- storage ---

  private setUp(room: Pick<Meta, "id" | "kind" | "name" | "ttl" | "owner">) {
    this.sql.exec(`
      CREATE TABLE messages (
        seq INTEGER PRIMARY KEY,
        uid TEXT NOT NULL,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        body TEXT NOT NULL,
        reply_to INTEGER,
        image TEXT,
        edited INTEGER NOT NULL DEFAULT 0,
        reactions TEXT NOT NULL DEFAULT '{}',
        votes TEXT NOT NULL DEFAULT '{}',
        nonce TEXT NOT NULL
      );
      CREATE TABLE members (uid TEXT PRIMARY KEY, profile TEXT NOT NULL, banned INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
      CREATE TABLE images (id TEXT PRIMARY KEY, uid TEXT NOT NULL, at INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL);
    `);
    this.meta = { ...room, locked: false, lastActive: Date.now(), seq: 0 };
    this.ctx.storage.kv.put("meta", this.meta);
  }

  private saveMeta(change: Partial<Meta>) {
    this.meta = { ...this.meta!, ...change };
    this.ctx.storage.kv.put("meta", this.meta);
  }

  private saveProfile(uid: string, profile: string) {
    if (this.member(uid)?.profile === profile) return false;
    this.sql.exec(
      "INSERT INTO members (uid, profile) VALUES (?, ?) ON CONFLICT (uid) DO UPDATE SET profile = excluded.profile",
      uid, profile,
    );
    return true;
  }

  private member(uid: string) {
    return this.sql.exec<{ profile: string; banned: number }>("SELECT profile, banned FROM members WHERE uid = ?", uid).toArray()[0];
  }

  private cutoff() {
    return Date.now() - this.meta!.ttl * 1000;
  }

  private row(seq: unknown) {
    if (!isSeq(seq)) return undefined;
    return this.sql
      .exec<Row>("SELECT * FROM messages WHERE seq = ? AND at > ? AND kind != 'gone'", seq, this.cutoff())
      .toArray()[0];
  }

  private page(before: number): Page {
    const rows = this.sql
      .exec<Row>("SELECT * FROM messages WHERE seq < ? AND at > ? ORDER BY seq DESC LIMIT ?", before, this.cutoff(), LIMITS.page + 1)
      .toArray();
    const more = rows.length > LIMITS.page;
    const messages = rows.slice(0, LIMITS.page).reverse().map((row) => this.toWire(row));
    const profiles: Record<string, string> = {};
    this.addProfiles(profiles, messages.map((message) => message.uid));
    return { messages, more, profiles };
  }

  private addProfiles(into: Record<string, string>, uids: string[]) {
    for (const uid of new Set(uids)) into[uid] ??= this.member(uid)?.profile ?? "";
  }

  private toWire(row: Row): WireMessage {
    return {
      seq: row.seq,
      uid: row.uid,
      at: row.at,
      kind: row.kind,
      body: row.body,
      replyTo: row.reply_to,
      image: row.image,
      edited: row.edited === 1,
      reactions: JSON.parse(row.reactions),
      votes: JSON.parse(row.votes),
      nonce: row.nonce,
    };
  }

  // --- people ---

  /** Hashed with the room id, so nobody can tell you're the same person in two different rooms. */
  private async uidFor(secret: string, roomId: string) {
    return base64url((await digest(`${roomId}|${secret}`)).slice(0, 9));
  }

  private async isAdmin(key: unknown) {
    if (!this.env.ADMIN_KEY || !isText(key, 200)) return false;
    // compare hashes, so how long it takes says nothing about how close the guess was
    return crypto.subtle.timingSafeEqual(await digest(key), await digest(this.env.ADMIN_KEY));
  }

  private canModerate(seat: Seat) {
    return seat.admin || seat.uid === this.meta?.owner;
  }

  private seat(ws: WebSocket) {
    return ws.deserializeAttachment() as Seat | null;
  }

  /** Everyone connected, once each no matter how many tabs they have open. */
  private people(): WirePerson[] {
    const people = new Map<string, WirePerson>();
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.seat(ws);
      if (!seat) continue;
      const known = people.get(seat.uid);
      people.set(seat.uid, {
        uid: seat.uid,
        here: seat.here || (known?.here ?? false),
        read: Math.max(seat.read, known?.read ?? 0),
      });
    }
    return [...people.values()];
  }

  private person(uid: string) {
    return this.people().find((person) => person.uid === uid);
  }

  private move(ws: WebSocket, seat: Seat, change: Partial<Seat>, quietly = false) {
    ws.serializeAttachment({ ...seat, ...change });
    // someone closing the tab says "not here" on their way out, and by now they can already be gone
    const person = this.person(seat.uid);
    if (person && !quietly) this.broadcast({ t: "person", person }, seat.uid);
  }

  // --- talking ---

  private tell(ws: WebSocket, frame: ServerFrame) {
    try {
      ws.send(JSON.stringify(frame));
    } catch {
      // it closed while we were writing, webSocketClose cleans up
    }
  }

  private broadcast(frame: ServerFrame, exceptUid?: string) {
    const data = JSON.stringify(frame);
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.seat(ws);
      if (!seat || seat.uid === exceptUid) continue;
      try {
        ws.send(data);
      } catch {
        // same as above
      }
    }
  }

  private patch(seq: number, patch: MessagePatch) {
    this.broadcast({ t: "patch", seq, patch });
  }

  /** Two token buckets per connection: a strict one for messages, a loose one for everything else. */
  private allowed(ws: WebSocket, type: ClientFrame["t"]) {
    const now = Date.now();
    const bucket = this.buckets.get(ws) ?? { chat: 8, other: 40, at: now };
    const seconds = (now - bucket.at) / 1000;
    bucket.chat = Math.min(8, bucket.chat + seconds);
    bucket.other = Math.min(40, bucket.other + seconds * 8);
    bucket.at = now;
    this.buckets.set(ws, bucket);

    // guessing the admin key burns the strict bucket too
    const which = type === "send" || type === "edit" || type === "admin" ? "chat" : "other";
    if (bucket[which] < 1) return false;
    bucket[which] -= 1;
    return true;
  }
}
