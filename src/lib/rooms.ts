import { LOBBY } from "../../shared/protocol.ts";
import { makeKey, readKey, seal } from "./crypto.ts";
import { me } from "./me.ts";
import { savedStore } from "./store.ts";

export interface SavedRoom {
  id: string;
  key: string;
  name: string;
  /** the last message you saw, for counting unread ones */
  seen: number;
}

/** Rooms you've been in, most recent first. Only this browser knows the list. */
export const rooms = savedStore<SavedRoom[]>("rooms", (saved) =>
  Array.isArray(saved) ? saved.filter((room) => room && typeof room.id === "string") : [],
);

export const savedRoom = (id: string) => rooms.get().find((room) => room.id === id);

export function rememberRoom(id: string, key: string) {
  if (savedRoom(id)) return;
  rooms.set((list) => [{ id, key, name: id === LOBBY ? "Lobby" : "", seen: 0 }, ...list].slice(0, 50));
}

export function updateRoom(id: string, change: Partial<SavedRoom>) {
  const room = savedRoom(id);
  if (!room || Object.entries(change).every(([field, value]) => room[field as keyof SavedRoom] === value)) return;
  rooms.set((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));
}

export const forgetRoom = (id: string) => rooms.set((list) => list.filter((room) => room.id !== id));

export const roomPath = (id: string, key: string) => (id === LOBBY ? "/lobby" : `/r/${id}#${key}`);

export async function createRoom(name: string, ttl: number) {
  const key = makeKey();
  const response = await fetch("/api/rooms", {
    method: "POST",
    body: JSON.stringify({ name: await seal(await readKey(key), name), ttl, secret: me.get().secret }),
  }).catch(() => null);
  if (!response) throw new Error("Can't reach the server. Check your connection and try again.");
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? "Couldn't make the room. Try again.");
  rememberRoom(result.id, key);
  updateRoom(result.id, { name });
  return roomPath(result.id, key);
}
