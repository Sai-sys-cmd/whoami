import { useSyncExternalStore } from "react";
import {
  CLOSED,
  LOBBY,
  type ClientFrame,
  type MessageKind,
  type Page,
  type ServerFrame,
  type WireMessage,
  type WirePerson,
  type WireRoom,
} from "../../shared/protocol.ts";
import { readContent, readProfile, type Content, type Profile } from "./content.ts";
import { open, openBytes, randomText, readKey, seal, sealBytes } from "./crypto.ts";
import { me } from "./me.ts";
import { preparePicture } from "./pictures.ts";
import { rememberRoom, savedRoom, updateRoom } from "./rooms.ts";

export type Status = "connecting" | "open" | "offline" | "badKey" | keyof Omit<typeof CLOSED, "badHello">;

export interface ChatMessage {
  /** null until the server has it */
  seq: number | null;
  nonce: string;
  uid: string;
  at: number;
  kind: MessageKind;
  /** null when it couldn't be decrypted */
  content: Content | null;
  replyTo: number | null;
  image: string | null;
  edited: boolean;
  reactions: Record<string, string[]>;
  votes: Record<string, number>;
  failed?: string;
  /** just arrived while you were watching, so it gets to decrypt on screen */
  fresh?: boolean;
}

export interface RoomState {
  status: Status;
  room: WireRoom | null;
  name: string;
  me: string;
  admin: boolean;
  messages: ChatMessage[];
  more: boolean;
  loading: boolean;
  people: WirePerson[];
  profiles: Record<string, Profile>;
  typing: string[];
  notice: string;
}

interface Draft {
  message: ChatMessage;
  picture?: Blob;
  sent: boolean;
}

const RETRY_STEPS = [500, 1000, 2000, 4000, 8000, 15_000];
const ENDED: Record<number, Status> = {
  [CLOSED.removed]: "removed",
  [CLOSED.noRoom]: "noRoom",
  [CLOSED.locked]: "locked",
  [CLOSED.full]: "full",
};

/** One room, from the browser's side: the connection, the decrypting, and everything on screen. */
export class RoomClient {
  state: RoomState = {
    status: "connecting",
    room: null,
    name: "",
    me: "",
    admin: false,
    messages: [],
    more: false,
    loading: false,
    people: [],
    profiles: {},
    typing: [],
    notice: "",
  };
  /** Called for every new message from someone else. */
  onMessage?: (message: ChatMessage, from: Profile) => void;

  private listeners = new Set<() => void>();
  private socket: WebSocket | undefined;
  private key: CryptoKey | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private drafts = new Map<string, Draft>();
  private pictures = new Map<string, Promise<string>>();
  private here = false;
  private tries = 0;
  private clockOffset = 0;
  private lastTyped = 0;
  private stopped = false;
  private timers: { retry?: number; ping?: number; pong?: number; sweep?: number; notice?: number } = {};
  private typingTimers = new Map<string, number>();
  private unsubscribe: () => void;

  constructor(readonly id: string, readonly keyText: string) {
    let profile = me.get().profile;
    this.unsubscribe = me.subscribe(() => {
      if (me.get().profile === profile) return;
      profile = me.get().profile;
      void seal(this.key, profile).then((sealed) => this.emit({ t: "profile", profile: sealed }));
    });
    addEventListener("online", this.reconnectNow);
    document.addEventListener("visibilitychange", this.reconnectNow);
    this.timers.sweep = window.setInterval(() => this.sweep(), 10_000);
    void this.start();
  }

  private async start() {
    if (this.id !== LOBBY) {
      this.key = await readKey(this.keyText);
      if (!this.key) return this.set({ status: "badKey" });
    }
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.unsubscribe();
    removeEventListener("online", this.reconnectNow);
    document.removeEventListener("visibilitychange", this.reconnectNow);
    Object.values(this.timers).forEach((timer) => clearTimeout(timer));
    this.typingTimers.forEach((timer) => clearTimeout(timer));
    this.pictures.forEach((url) => void url.then(URL.revokeObjectURL, () => {}));
    this.socket?.close();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private set(change: Partial<RoomState>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }

  // --- connection ---

  private connect() {
    if (this.stopped) return;
    clearTimeout(this.timers.retry);
    const url = new URL(`/api/rooms/${this.id}/socket`, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    this.socket = socket;

    socket.onopen = async () => {
      const { secret, profile } = me.get();
      const adminKey = sessionStorage.getItem("whoami:admin") ?? undefined;
      const hello: ClientFrame = { t: "hello", secret, profile: await seal(this.key, profile), here: this.here, adminKey };
      if (socket === this.socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(hello));
      this.heartbeat();
    };
    socket.onmessage = (event) => {
      clearTimeout(this.timers.pong);
      if (event.data === "pong") return;
      const frame = JSON.parse(event.data) as ServerFrame;
      // decrypting takes a moment, so frames wait their turn or they'd land out of order
      this.queue = this.queue.then(() => this.handle(frame)).catch((error) => console.error("Bad frame", frame.t, error));
    };
    socket.onclose = (event) => {
      if (socket !== this.socket) return;
      clearInterval(this.timers.ping);
      clearTimeout(this.timers.pong);
      const ended = ENDED[event.code];
      if (ended) {
        this.queue = this.queue.then(() => this.set({ status: ended, people: [], typing: [], messages: [] }));
        return;
      }
      if (this.stopped) return;
      this.set({ status: this.state.room ? "offline" : "connecting", typing: [], loading: false });
      const wait = RETRY_STEPS[Math.min(this.tries++, RETRY_STEPS.length - 1)];
      this.timers.retry = window.setTimeout(() => this.connect(), wait * (0.75 + Math.random() / 2));
    };
  }

  /** The wifi came back or the tab woke up, so don't sit out the rest of the wait. */
  private reconnectNow = () => {
    const { status } = this.state;
    if (document.hidden || (status !== "offline" && status !== "connecting")) return;
    if (this.socket?.readyState === WebSocket.CLOSED) {
      this.tries = 0;
      this.connect();
    }
  };

  /** A dead connection can look open for minutes, so ask now and then and hang up if nobody answers. */
  private heartbeat() {
    clearInterval(this.timers.ping);
    this.timers.ping = window.setInterval(() => {
      const socket = this.socket;
      if (socket?.readyState !== WebSocket.OPEN) return;
      socket.send("ping");
      clearTimeout(this.timers.pong);
      this.timers.pong = window.setTimeout(() => {
        if (socket !== this.socket) return;
        const lost = socket.onclose;
        socket.onclose = null;
        socket.close();
        lost?.call(socket, new CloseEvent("close", { code: 1006 }));
      }, 10_000);
    }, 30_000);
  }

  private emit(frame: ClientFrame) {
    if (this.state.status !== "open" || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(frame));
    return true;
  }

  // --- what the server says ---

  private async handle(frame: ServerFrame) {
    switch (frame.t) {
      case "welcome":
        return this.welcome(frame);
      case "history": {
        const { messages, profiles } = await this.readPage(frame);
        this.set({
          messages: [...messages, ...this.state.messages],
          profiles: { ...profiles, ...this.state.profiles },
          more: frame.more,
          loading: false,
        });
        return;
      }
      case "message": {
        const message = await this.readMessage(frame.message);
        message.fresh = this.key !== null && message.uid !== this.state.me && this.here;
        this.drafts.delete(message.nonce);
        const known = this.state.messages.some((other) => other.seq === message.seq);
        const rest = this.state.messages.filter((other) => other.seq !== null || other.nonce !== message.nonce);
        if (!known) this.set({ messages: this.inOrder([...rest, message]) });
        this.stopTyping(message.uid);
        if (message.uid !== this.state.me && !known) this.onMessage?.(message, this.profile(message.uid));
        return;
      }
      case "patch": {
        const { body, ...rest } = frame.patch;
        const change: Partial<ChatMessage> = rest;
        if (body !== undefined) change.content = readContent(await open(this.key, body));
        return this.change(frame.seq, change);
      }
      case "gone": {
        const gone = new Set(frame.seqs);
        const blank = { kind: "gone", content: null, image: null, reactions: {}, votes: {} } as const;
        return this.set({
          messages: this.state.messages.map((message) => (gone.has(message.seq!) ? { ...message, ...blank } : message)),
        });
      }
      case "expired":
        return this.set({ messages: this.state.messages.filter((message) => message.seq === null || message.seq > frame.through) });
      case "joined":
        return this.set({
          people: [...this.state.people.filter((person) => person.uid !== frame.person.uid), frame.person],
          profiles: { ...this.state.profiles, [frame.person.uid]: readProfile(await open(this.key, frame.profile)) },
        });
      case "left":
        this.stopTyping(frame.uid);
        return this.set({ people: this.state.people.filter((person) => person.uid !== frame.uid) });
      case "person":
        return this.set({
          people: this.state.people.map((person) => (person.uid === frame.person.uid ? frame.person : person)),
        });
      case "profile":
        return this.set({
          profiles: { ...this.state.profiles, [frame.uid]: readProfile(await open(this.key, frame.profile)) },
        });
      case "typing":
        this.stopTyping(frame.uid);
        if (!frame.on) return;
        this.typingTimers.set(frame.uid, window.setTimeout(() => this.stopTyping(frame.uid), 5000));
        return this.set({ typing: [...this.state.typing, frame.uid] });
      case "locked":
        return this.set({ room: { ...this.state.room!, locked: frame.locked } });
      case "admin":
        if (!frame.ok) sessionStorage.removeItem("whoami:admin");
        this.set({ admin: frame.ok });
        return this.notice(frame.ok ? "You can moderate this room now." : "That's not the admin key.");
      case "error":
        if (!frame.nonce) return this.notice(frame.text);
        return this.failDraft(frame.nonce, frame.text);
    }
  }

  private async welcome(frame: Extract<ServerFrame, { t: "welcome" }>) {
    const name = await open(this.key, frame.room.name);
    // if we can't read the room's name we can't read anything else either
    if (typeof name !== "string") {
      this.stop();
      return this.set({ status: "badKey" });
    }
    this.tries = 0;
    this.clockOffset = frame.now - Date.now();
    const { messages, profiles } = await this.readPage(frame);

    // keep older messages that were already loaded, unless we missed more than a page while offline
    const first = messages[0]?.seq ?? Infinity;
    const older = this.state.messages.filter((message) => message.seq !== null && message.seq < first);
    const joinsUp = !frame.more || older.at(-1)?.seq === first - 1;
    const drafts = [...this.drafts.values()].map((draft) => draft.message);

    this.set({
      status: "open",
      room: frame.room,
      name,
      me: frame.you,
      admin: frame.admin,
      people: frame.people,
      profiles: { ...this.state.profiles, ...profiles },
      messages: this.inOrder([...(joinsUp ? older : []), ...messages, ...drafts]),
      more: joinsUp && older.length ? this.state.more : frame.more,
      loading: false,
    });
    rememberRoom(this.id, this.keyText);
    updateRoom(this.id, { name });
    for (const draft of this.drafts.values()) if (!draft.message.failed) void this.deliver(draft);
  }

  private async readPage(page: Page) {
    const messages = await Promise.all(page.messages.map((message) => this.readMessage(message)));
    const profiles = await Promise.all(
      Object.entries(page.profiles).map(async ([uid, sealed]) => [uid, readProfile(await open(this.key, sealed))] as const),
    );
    return { messages, profiles: Object.fromEntries(profiles) };
  }

  private async readMessage({ body, ...message }: WireMessage): Promise<ChatMessage> {
    return { ...message, content: message.kind === "gone" ? null : readContent(await open(this.key, body)) };
  }

  /** By number, with anything still sending at the end. */
  private inOrder(messages: ChatMessage[]) {
    return messages.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || a.at - b.at);
  }

  private change(seq: number, change: Partial<ChatMessage>) {
    this.set({ messages: this.state.messages.map((message) => (message.seq === seq ? { ...message, ...change } : message)) });
  }

  private stopTyping(uid: string) {
    clearTimeout(this.typingTimers.get(uid));
    this.typingTimers.delete(uid);
    if (this.state.typing.includes(uid)) this.set({ typing: this.state.typing.filter((other) => other !== uid) });
  }

  /** Expired messages go away on time, even if the server hasn't cleaned them up yet. */
  private sweep() {
    const { room, messages } = this.state;
    if (!room) return;
    const cutoff = this.now() - room.ttl * 1000;
    if (messages.some((message) => message.seq !== null && message.at <= cutoff)) {
      this.set({ messages: messages.filter((message) => message.seq === null || message.at > cutoff) });
    }
  }

  notice(text: string) {
    clearTimeout(this.timers.notice);
    this.set({ notice: text });
    this.timers.notice = window.setTimeout(() => this.set({ notice: "" }), 4000);
  }

  // --- what you do ---

  now = () => Date.now() + this.clockOffset;

  profile = (uid: string) => this.state.profiles[uid] ?? readProfile(null);

  async say(content: Content, options: { kind?: "text" | "poll"; replyTo?: number | null; picture?: File } = {}) {
    let picture: Blob | undefined;
    if (options.picture) {
      const prepared = await preparePicture(options.picture);
      picture = prepared.blob;
      content = { ...content, picture: prepared.picture };
    }
    const message: ChatMessage = {
      seq: null,
      nonce: randomText(12),
      uid: this.state.me,
      at: this.now(),
      kind: picture ? "image" : (options.kind ?? "text"),
      content,
      replyTo: options.replyTo ?? null,
      image: null,
      edited: false,
      reactions: {},
      votes: {},
    };
    if (picture) this.pictures.set(message.nonce, Promise.resolve(URL.createObjectURL(picture)));
    const draft = { message, picture, sent: false };
    this.drafts.set(message.nonce, draft);
    this.lastTyped = 0;
    this.set({ messages: [...this.state.messages, message] });
    await this.deliver(draft);
  }

  private async deliver(draft: Draft) {
    const { message } = draft;
    // if we're offline it stays a draft, and goes out when the connection is back
    if (this.state.status !== "open") return;
    if (draft.picture && !message.image) {
      const response = await fetch(`/api/rooms/${this.id}/images`, {
        method: "POST",
        headers: { authorization: `Bearer ${me.get().secret}` },
        body: await sealBytes(this.key!, await draft.picture.arrayBuffer()),
      }).catch(() => null);
      const result = await response?.json().catch(() => null);
      if (!result?.id) return this.failDraft(message.nonce, result?.error ?? "The picture didn't upload.");
      message.image = result.id;
      this.pictures.set(result.id, this.pictures.get(message.nonce)!);
    }
    const body = await seal(this.key, message.content);
    if (!this.drafts.has(message.nonce)) return;
    const { nonce, replyTo, image } = message;
    const kind = message.kind as "text" | "image" | "poll";
    draft.sent = this.emit({ t: "send", nonce, kind, body, replyTo, image, retry: draft.sent }) || draft.sent;
  }

  private failDraft(nonce: string, reason: string) {
    const draft = this.drafts.get(nonce);
    if (!draft) return;
    draft.message = { ...draft.message, failed: reason };
    this.set({ messages: this.state.messages.map((message) => (message.nonce === nonce ? draft.message : message)) });
  }

  retry(nonce: string) {
    const draft = this.drafts.get(nonce);
    if (!draft) return;
    draft.message = { ...draft.message, failed: undefined };
    this.set({ messages: this.state.messages.map((message) => (message.nonce === nonce ? draft.message : message)) });
    void this.deliver(draft);
  }

  discard(nonce: string) {
    this.drafts.delete(nonce);
    this.set({ messages: this.state.messages.filter((message) => message.nonce !== nonce) });
  }

  async edit(message: ChatMessage, text: string) {
    const body = await seal(this.key, { ...message.content, text });
    if (!this.emit({ t: "edit", seq: message.seq!, body })) this.notice("You're offline, so that edit wasn't saved.");
  }

  typing(on: boolean) {
    if (on ? Date.now() - this.lastTyped < 3000 : !this.lastTyped) return;
    this.lastTyped = on ? Date.now() : 0;
    this.emit({ t: "typing", on });
  }

  /** For the things that make no sense to queue up while offline. */
  private act(frame: ClientFrame) {
    if (!this.emit(frame)) this.notice("You're offline. Try that again in a second.");
  }

  delete = (seq: number) => this.act({ t: "delete", seq });
  react = (seq: number, emoji: string) => this.act({ t: "react", seq, emoji });
  vote = (seq: number, choice: number | null) => this.act({ t: "vote", seq, choice });
  lock = (locked: boolean) => this.act({ t: "lock", locked });
  kick = (uid: string, wipe: boolean) => this.act({ t: "kick", uid, wipe });
  end = () => this.act({ t: "end" });

  becomeAdmin(key: string) {
    sessionStorage.setItem("whoami:admin", key);
    this.act({ t: "admin", key });
  }

  loadOlder() {
    const { more, loading, messages } = this.state;
    const first = messages.find((message) => message.seq !== null)?.seq;
    if (!more || loading || !first) return;
    if (this.emit({ t: "history", before: first })) this.set({ loading: true });
  }

  /** Whether you're actually looking at this room. Closes your avatar's eyes for everyone else when you're not. */
  look(here: boolean) {
    if (here === this.here) return;
    this.here = here;
    this.emit({ t: "here", here });
  }

  markRead() {
    const seq = this.state.messages.findLast((message) => message.seq !== null)?.seq ?? 0;
    if (seq <= (savedRoom(this.id)?.seen ?? 0)) return;
    updateRoom(this.id, { seen: seq });
    this.emit({ t: "read", seq });
  }

  /** Downloads and unlocks a picture once, then hands out the same address for it. */
  picture(id: string, type: string) {
    let url = this.pictures.get(id);
    if (!url) {
      url = (async () => {
        const response = await fetch(`/api/rooms/${this.id}/images/${id}`);
        if (!response.ok) throw new Error("gone");
        const data = await openBytes(this.key!, new Uint8Array(await response.arrayBuffer()));
        return URL.createObjectURL(new Blob([data], { type }));
      })();
      this.pictures.set(id, url);
      url.catch(() => this.pictures.delete(id));
    }
    return url;
  }
}

export const useRoomState = (client: RoomClient) => useSyncExternalStore(client.subscribe, () => client.state);

export const countUnread = (state: RoomState, seen: number) =>
  state.messages.filter((message) => message.seq !== null && message.seq > seen && message.kind !== "gone" && message.uid !== state.me)
    .length;
