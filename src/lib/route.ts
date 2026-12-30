import { useSyncExternalStore } from "react";
import { LOBBY } from "../../shared/protocol.ts";
import { savedRoom } from "./rooms.ts";

export function navigate(to: string, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}

function subscribe(listener: () => void) {
  addEventListener("popstate", listener);
  return () => removeEventListener("popstate", listener);
}

/** The room in the address bar, or null for the front page. */
export function useRoute(): { id: string; key: string } | null {
  const address = useSyncExternalStore(subscribe, () => location.pathname + location.hash);
  if (/^\/lobby\/?(#|$)/.test(address)) return { id: LOBBY, key: "" };
  const match = address.match(/^\/r\/([a-z0-9]+)\/?(?:#(.*))?$/);
  if (!match) return null;
  // a link that lost its key still works if this browser has been in the room before
  return { id: match[1], key: match[2] || savedRoom(match[1])?.key || "" };
}
