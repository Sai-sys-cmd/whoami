// Everything the browser and the server say to each other. Both sides import this file.

export const LOBBY = "lobby";

export const LIMITS = {
  text: 4000, // characters someone can type
  body: 24_000, // the same message once it's encrypted, encoded and has quotes or polls in it
  profile: 600,
  roomName: 400,
  frame: 32_000,
  page: 60,
  messagesPerRoom: 5000,
  peoplePerRoom: 100,
  emojiPerMessage: 12,
  pollOptions: 6,
  imageBytes: 1_000_000,
  imageBytesPerRoom: 30_000_000,
};

const HOUR = 3600;
const DAY = 24 * HOUR;

/** How long messages can live, in seconds. */
export const LIFETIMES = [HOUR, DAY, 7 * DAY, 30 * DAY] as const;

/** A room nobody has written in for this long gets deleted, in seconds. */
export const ROOM_IDLE = 30 * DAY;

export type RoomKind = "public" | "private";
export type MessageKind = "text" | "image" | "poll" | "gone";

/**
 * `body`, `profile` and the room's `name` are opaque to the server. In private rooms they're
 * encrypted in the browser, in the lobby they're plain JSON.
 */
export interface WireMessage {
  seq: number;
  uid: string;
  at: number;
  kind: MessageKind;
  body: string;
  replyTo: number | null;
  image: string | null;
  edited: boolean;
  reactions: Record<string, string[]>;
  votes: Record<string, number>;
  nonce: string;
}

export interface WirePerson {
  uid: string;
  here: boolean; // looking at the room right now, not just connected
  read: number;
}

export interface WireRoom {
  id: string;
  kind: RoomKind;
  name: string;
  ttl: number;
  owner: string | null;
  locked: boolean;
}

export type ClientFrame =
  | { t: "hello"; secret: string; profile: string; here: boolean; adminKey?: string }
  | {
      t: "send";
      nonce: string;
      kind: "text" | "image" | "poll";
      body: string;
      replyTo?: number | null;
      image?: string | null;
      retry?: boolean;
    }
  | { t: "edit"; seq: number; body: string }
  | { t: "delete"; seq: number }
  | { t: "react"; seq: number; emoji: string }
  | { t: "vote"; seq: number; choice: number | null }
  | { t: "typing"; on: boolean }
  | { t: "read"; seq: number }
  | { t: "here"; here: boolean }
  | { t: "profile"; profile: string }
  | { t: "history"; before: number }
  | { t: "admin"; key: string }
  | { t: "lock"; locked: boolean }
  | { t: "kick"; uid: string; wipe: boolean }
  | { t: "end" };

export type Page = { messages: WireMessage[]; more: boolean; profiles: Record<string, string> };

export type MessagePatch = Partial<Pick<WireMessage, "body" | "edited" | "reactions" | "votes">>;

export type ServerFrame =
  | ({ t: "welcome"; you: string; admin: boolean; room: WireRoom; people: WirePerson[]; now: number } & Page)
  | ({ t: "history" } & Page)
  | { t: "message"; message: WireMessage }
  | { t: "patch"; seq: number; patch: MessagePatch }
  | { t: "gone"; seqs: number[] }
  | { t: "expired"; through: number }
  | { t: "joined"; person: WirePerson; profile: string }
  | { t: "left"; uid: string }
  | { t: "person"; person: WirePerson }
  | { t: "profile"; uid: string; profile: string }
  | { t: "typing"; uid: string; on: boolean }
  | { t: "locked"; locked: boolean }
  | { t: "admin"; ok: boolean }
  | { t: "error"; text: string; nonce?: string };

/** Close codes the client should not reconnect after. */
export const CLOSED = {
  badHello: 4001,
  removed: 4003,
  noRoom: 4004,
  locked: 4005,
  full: 4006,
} as const;
