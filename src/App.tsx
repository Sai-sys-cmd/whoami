import { useEffect } from "react";
import { Landing } from "./components/Landing.tsx";
import { RoomPage } from "./components/RoomPage.tsx";
import { unreadIn, useHub } from "./lib/hub.ts";
import { rooms } from "./lib/rooms.ts";
import { useRoute } from "./lib/route.ts";

export function App() {
  const route = useRoute();
  useHub();
  const unread = rooms.get().reduce((sum, room) => sum + unreadIn(room), 0);

  useEffect(() => {
    document.title = unread ? `(${unread}) whoami` : "whoami";
  }, [unread]);

  return route ? <RoomPage key={route.id + route.key} id={route.id} roomKey={route.key} /> : <Landing />;
}
