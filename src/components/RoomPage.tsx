import { Menu, Search, UserPlus, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LOBBY } from "../../shared/protocol.ts";
import { duration } from "../lib/format.ts";
import { clientFor, connectRecent, leaveRoom, lookAt } from "../lib/hub.ts";
import { useRoomState, type ChatMessage, type Status } from "../lib/room-client.ts";
import { roomPath } from "../lib/rooms.ts";
import { navigate } from "../lib/route.ts";
import { Composer } from "./Composer.tsx";
import { InviteDialog } from "./InviteDialog.tsx";
import { MeDialog } from "./MeDialog.tsx";
import { MessageList } from "./MessageList.tsx";
import { PeopleDialog } from "./PeopleDialog.tsx";
import { SearchResults } from "./SearchResults.tsx";
import { Sidebar } from "./Sidebar.tsx";

const DEAD_ENDS: Partial<Record<Status, [title: string, text: string]>> = {
  badKey: ["This link is missing its key", "The part after the # got cut off or changed. Ask for the link again and open the whole thing."],
  noRoom: ["This room is gone", "Whoever made it deleted it, or nobody used it for a month."],
  removed: ["You were removed from this room", "The person who made it doesn't want you in here."],
  locked: ["This room is locked", "Nobody new can come in right now. Ask someone inside to unlock it."],
  full: ["This room is full", "It fits 100 people. Try again when someone leaves."],
};

export function RoomPage({ id, roomKey }: { id: string; roomKey: string }) {
  const client = clientFor(id, roomKey);
  const state = useRoomState(client);
  const [dialog, setDialog] = useState<"invite" | "people" | "me" | null>(null);
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [jump, setJump] = useState<{ seq: number } | null>(null);
  const [dropped, setDropped] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    connectRecent();
    const look = () => lookAt(id);
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      lookAt(null);
    };
  }, [id, client]);

  // a link that lost its key gets it back in the address bar, so copying it from there works
  useEffect(() => {
    if (id !== LOBBY && roomKey && location.hash.slice(1) !== roomKey) navigate(roomPath(id, roomKey), true);
  }, [id, roomKey]);

  const reply = useCallback((message: ChatMessage) => {
    setEditing(null);
    setReplyTo(message);
    composer.current?.focus();
  }, []);
  const edit = useCallback((message: ChatMessage) => {
    setReplyTo(null);
    setEditing(message);
    composer.current?.focus();
  }, []);
  const jumpTo = useCallback((seq: number) => {
    setSearch(null);
    setJump({ seq });
  }, []);
  const closeDialog = useCallback(() => setDialog(null), []);

  const deadEnd = DEAD_ENDS[state.status];
  const { room } = state;
  const isPrivate = id !== LOBBY;

  return (
    <div className="app" data-menu={menu || undefined}>
      <Sidebar current={id} onGo={() => setMenu(false)} onEditMe={() => setDialog("me")} />
      <button type="button" className="scrim" aria-label="Close the menu" tabIndex={menu ? 0 : -1} onClick={() => setMenu(false)} />

      <main
        className="room"
        onDragOver={(event) => {
          if (!isPrivate || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setDragging(false)}
        onDrop={(event) => {
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (!isPrivate || !file) return;
          event.preventDefault();
          setDropped(file);
        }}
      >
        <header className="room-top">
          <button type="button" className="icon-button menu-button" aria-label="Your rooms" onClick={() => setMenu(true)}><Menu /></button>
          {search === null ? (
            <>
              <div className="room-name">
                <h1>{state.name || (deadEnd ? "whoami" : "Connecting")}</h1>
                {room && (
                  <p>
                    {isPrivate ? "Encrypted" : "Public, anyone can read this"}
                    {room.locked && ", locked"}. Messages vanish after {duration(room.ttl)}.
                  </p>
                )}
              </div>
              {room && !deadEnd && (
                <>
                  <button type="button" className="icon-button" aria-label="Search messages" onClick={() => setSearch("")}><Search /></button>
                  <button type="button" className="icon-button" aria-label={`People, ${state.people.length} in here`} onClick={() => setDialog("people")}>
                    <Users /><span>{state.people.length}</span>
                  </button>
                  <button type="button" className="button small" aria-label="Invite someone" onClick={() => setDialog("invite")}><UserPlus /> <span>Invite</span></button>
                </>
              )}
            </>
          ) : (
            <form className="search" role="search" onSubmit={(event) => event.preventDefault()}>
              <input
                type="search"
                autoFocus
                placeholder="Search this room"
                aria-label="Search this room"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && setSearch(null)}
              />
              <button type="button" className="icon-button" aria-label="Close search" onClick={() => setSearch(null)}><X /></button>
            </form>
          )}
        </header>

        {deadEnd ? (
          <div className="dead-end">
            <h2>{deadEnd[0]}</h2>
            <p>{deadEnd[1]}</p>
            <button type="button" className="button" onClick={() => {
              leaveRoom(id);
              navigate("/", true);
            }}>
              Start a new room
            </button>
          </div>
        ) : (
          <>
            {search !== null && <SearchResults client={client} search={search} onPick={jumpTo} />}
            <MessageList client={client} hidden={search !== null} jump={jump} onJump={jumpTo} onReply={reply} onEdit={edit} onInvite={() => setDialog("invite")} />
            {state.status === "offline" && <p className="banner" role="status">Lost the connection. Trying again, and anything you write will send when it's back.</p>}
            {state.notice && <p className="banner" role="status">{state.notice}</p>}
            <Composer
              client={client}
              input={composer}
              replyTo={replyTo}
              editing={editing}
              dropped={dropped}
              onDone={() => {
                setReplyTo(null);
                setEditing(null);
              }}
              onTakeDropped={() => setDropped(null)}
              onEdit={edit}
              onPeople={() => setDialog("people")}
            />
          </>
        )}
        {dragging && <div className="drop-here">Drop the picture to add it</div>}
      </main>

      {dialog === "invite" && <InviteDialog id={id} path={roomPath(id, roomKey)} onClose={closeDialog} />}
      {dialog === "people" && !deadEnd && <PeopleDialog client={client} onClose={closeDialog} />}
      {dialog === "me" && <MeDialog onClose={closeDialog} />}
    </div>
  );
}
