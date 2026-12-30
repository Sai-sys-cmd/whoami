import { useState } from "react";
import { LOBBY } from "../../shared/protocol.ts";
import { leaveRoom } from "../lib/hub.ts";
import { useRoomState, type RoomClient } from "../lib/room-client.ts";
import { navigate } from "../lib/route.ts";
import { Critter } from "./Critter.tsx";
import { Dialog } from "./Dialog.tsx";

export function PeopleDialog({ client, onClose }: { client: RoomClient; onClose: () => void }) {
  const state = useRoomState(client);
  const [removing, setRemoving] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const { room, people } = state;
  if (!room) return null;

  const owner = state.me === room.owner;
  const moderator = owner || state.admin;
  const sorted = [...people].sort((a, b) => Number(b.uid === state.me) - Number(a.uid === state.me) || Number(b.here) - Number(a.here));

  return (
    <Dialog title={people.length === 1 ? "Just you in here" : `${people.length} people in here`} onClose={onClose}>
      <ul className="people">
        {sorted.map(({ uid, here }) => {
          const profile = client.profile(uid);
          const facts = [uid === state.me && "you", uid === room.owner && "made this room", !here && "looking away"].filter(Boolean);
          return (
            <li key={uid}>
              <span className="perch"><Critter look={profile.look} closed={!here} size={34} /></span>
              <span>{profile.name}{facts.length > 0 && <small>{facts.join(", ")}</small>}</span>
              {moderator && uid !== state.me && uid !== room.owner && (
                removing === uid ? (
                  <span className="row">
                    <button type="button" className="button quiet small" onClick={() => client.kick(uid, false)}>Remove</button>
                    <button type="button" className="button danger small" onClick={() => client.kick(uid, true)}>Remove and delete messages</button>
                  </span>
                ) : (
                  <button type="button" className="button quiet small" onClick={() => setRemoving(uid)}>Remove</button>
                )
              )}
            </li>
          );
        })}
      </ul>

      {owner && (
        <label className="toggle">
          <input type="checkbox" checked={room.locked} onChange={(event) => client.lock(event.target.checked)} />
          <span>Lock the room<small>Nobody new gets in, even with the link. Do this after removing someone, or they can come back as someone else.</small></span>
        </label>
      )}

      <div className="row spread">
        <button type="button" className="button quiet" onClick={() => {
          leaveRoom(client.id);
          navigate("/");
        }}>
          {client.id === LOBBY ? "Leave the lobby" : "Leave this room"}
        </button>
        {owner && (ending ? (
          <button type="button" className="button danger" onClick={() => client.end()}>Yes, delete it for everyone</button>
        ) : (
          <button type="button" className="button danger" onClick={() => setEnding(true)}>Delete room</button>
        ))}
      </div>
    </Dialog>
  );
}
