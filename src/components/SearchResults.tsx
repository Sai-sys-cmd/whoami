import { useEffect } from "react";
import { clock, dayLabel } from "../lib/format.ts";
import { useRoomState, type RoomClient } from "../lib/room-client.ts";

/** The server can't read messages, so it can't search them. The browser fetches the rest and looks itself. */
export function SearchResults({ client, search, onPick }: { client: RoomClient; search: string; onPick: (seq: number) => void }) {
  const { messages, more, loading } = useRoomState(client);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);

  useEffect(() => {
    if (words.length && more && !loading) client.loadOlder();
  });

  const found = words.length
    ? messages
        .filter((message) => {
          if (message.seq === null || !message.content) return false;
          const text = [client.profile(message.uid).name, message.content.text, ...(message.content.options ?? [])].join(" ").toLowerCase();
          return words.every((word) => text.includes(word));
        })
        .reverse()
        .slice(0, 100)
    : [];

  return (
    <div className="results">
      <p className="faint" role="status">
        {!words.length
          ? "Search by word or by who said it. This happens in your browser, the server never sees what you look for."
          : more
            ? "Looking through older messages"
            : found.length ? `${found.length} found` : "Nothing like that in here."}
      </p>
      <ul>
        {found.map((message) => (
          <li key={message.seq}>
            <button type="button" onClick={() => onPick(message.seq!)}>
              <b>{client.profile(message.uid).name}</b> <time>{dayLabel(message.at)}, {clock(message.at)}</time>
              <span>{message.content!.text || "Picture"}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
