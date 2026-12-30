import { useSyncExternalStore } from "react";
import { blip, notify } from "./alerts.ts";
import { countUnread, RoomClient } from "./room-client.ts";
import { forgetRoom, roomPath, rooms, savedRoom, type SavedRoom } from "./rooms.ts";
import { navigate } from "./route.ts";

// Your most recent rooms stay connected in the background, which is how the sidebar knows about
// messages in rooms you're not looking at. A quiet connection costs the server nothing.
const KEEP_OPEN = 8;

const clients = new Map<string, RoomClient>();
const listeners = new Set<() => void>();
let version = 0;
let current: string | null = null;

function changed() {
  version++;
  listeners.forEach((listener) => listener());
}
rooms.subscribe(changed);

export function clientFor(id: string, key: string) {
  const open = clients.get(id);
  if (open?.keyText === key) return open;
  open?.stop();

  const client = new RoomClient(id, key);
  client.subscribe(changed);
  client.onMessage = (_, from) => {
    if (current === id && !document.hidden) return;
    blip();
    notify(client.state.name, from.name, () => navigate(roomPath(id, key)));
  };
  clients.set(id, client);
  return client;
}

export function lookAt(id: string | null) {
  current = id;
  for (const [other, client] of clients) client.look(other === id && !document.hidden);
}

export const connectRecent = () => rooms.get().slice(0, KEEP_OPEN).forEach((room) => clientFor(room.id, room.key));

export function leaveRoom(id: string) {
  clients.get(id)?.stop();
  clients.delete(id);
  forgetRoom(id);
}

export function unreadIn(room: SavedRoom) {
  const client = clients.get(room.id);
  return client ? countUnread(client.state, savedRoom(room.id)?.seen ?? 0) : 0;
}

/** Re-renders whenever anything in any open room changes. */
export const useHub = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => version,
  );
