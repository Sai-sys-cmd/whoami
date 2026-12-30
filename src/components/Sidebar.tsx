import { Plus } from "lucide-react";
import { LOBBY } from "../../shared/protocol.ts";
import { unreadIn, useHub } from "../lib/hub.ts";
import { me } from "../lib/me.ts";
import { roomPath, rooms } from "../lib/rooms.ts";
import { navigate } from "../lib/route.ts";
import { Critter } from "./Critter.tsx";
import { LightSwitch } from "./Lights.tsx";

export function Sidebar({ current, onGo, onEditMe }: { current: string; onGo: () => void; onEditMe: () => void }) {
  useHub();
  const { profile } = me.use();
  const list = rooms.get();
  const go = (path: string) => (event: { preventDefault(): void }) => {
    event.preventDefault();
    onGo();
    navigate(path);
  };

  return (
    <aside className="sidebar">
      <header>
        <a className="wordmark" href="/" onClick={go("/")}>whoami</a>
        <LightSwitch />
      </header>
      <nav aria-label="Your rooms">
        {list.map((room) => {
          const unread = room.id === current ? 0 : unreadIn(room);
          const path = roomPath(room.id, room.key);
          return (
            <a key={room.id} href={path} aria-current={room.id === current ? "page" : undefined} onClick={go(path)}>
              <span>{room.name || "Unnamed room"}</span>
              {unread > 0 && <b aria-label={`${unread} unread`}>{unread > 99 ? "99+" : unread}</b>}
            </a>
          );
        })}
        {!list.some((room) => room.id === LOBBY) && <a href="/lobby" onClick={go("/lobby")}><span>Lobby</span></a>}
        <a className="new-room" href="/" onClick={go("/")}><Plus /> New room</a>
      </nav>
      <button type="button" className="you" onClick={onEditMe}>
        <span className="perch"><Critter look={profile.look} size={34} /></span>
        <span>{profile.name}<small>Change who you are</small></span>
      </button>
    </aside>
  );
}
