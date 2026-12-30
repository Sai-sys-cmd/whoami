import { useEffect, useRef, useState, type CSSProperties, type SubmitEvent } from "react";
import { LIFETIMES } from "../../shared/protocol.ts";
import type { Look } from "../lib/content.ts";
import { duration } from "../lib/format.ts";
import { me } from "../lib/me.ts";
import { createRoom, roomPath, rooms } from "../lib/rooms.ts";
import { navigate } from "../lib/route.ts";
import { Critter } from "./Critter.tsx";
import { LightSwitch } from "./Lights.tsx";
import { MeDialog } from "./MeDialog.tsx";
import { Scramble } from "./Scramble.tsx";

// left edge in %, width in px, how far it's ducked down in %, and what it looks like
const CROWD: [number, number, number, Look][] = [
  [-1, 150, 12, { color: 9, shape: 2, eyes: 0 }],
  [10, 96, 2, { color: 3, shape: 3, eyes: 1 }],
  [17, 176, 20, { color: 0, shape: 1, eyes: 1 }],
  [30, 84, 0, { color: 5, shape: 5, eyes: 3 }],
  [36, 134, 14, { color: 2, shape: 0, eyes: 2 }],
  [46, 74, 0, { color: 4, shape: 4, eyes: 0 }],
  [52, 162, 18, { color: 1, shape: 2, eyes: 1 }],
  [64, 104, 4, { color: 6, shape: 1, eyes: 3 }],
  [72, 144, 16, { color: 7, shape: 0, eyes: 0 }],
  [83, 84, 0, { color: 8, shape: 3, eyes: 2 }],
  [90, 160, 14, { color: 5, shape: 4, eyes: 1 }],
];

/** They watch your pointer. When you start typing they shut their eyes. */
function Crowd({ polite }: { polite: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const watch = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        for (const critter of ref.current?.children ?? []) {
          const box = critter.getBoundingClientRect();
          const x = event.clientX - (box.left + box.width / 2);
          const y = event.clientY - (box.top + box.height * 0.55);
          const reach = Math.min(1, Math.hypot(x, y) / 160) / (Math.hypot(x, y) || 1);
          (critter as HTMLElement).style.setProperty("--look-x", String(x * reach));
          (critter as HTMLElement).style.setProperty("--look-y", String(y * reach));
        }
      });
    };
    addEventListener("pointermove", watch);
    addEventListener("pointerdown", watch);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", watch);
      removeEventListener("pointerdown", watch);
    };
  }, []);

  return (
    <div className="crowd" ref={ref} aria-hidden="true">
      {CROWD.map(([left, size, duck, look], index) => (
        <div key={left} style={{ left: `${left}%`, "--size": `${size}px`, "--duck": `${duck}%`, "--turn": index } as CSSProperties}>
          <Critter look={look} closed={polite} />
        </div>
      ))}
    </div>
  );
}

export function Landing() {
  const { profile } = me.use();
  const saved = rooms.use();
  const [name, setName] = useState("");
  const [ttl, setTtl] = useState<number>(LIFETIMES[1]);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [lobby, setLobby] = useState(0);

  useEffect(() => {
    fetch("/api/lobby")
      .then((response) => response.json())
      .then(({ people }) => setLobby(Number(people) || 0))
      .catch(() => {}); // the link works either way
  }, []);

  async function start(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      navigate(await createRoom(name.trim().slice(0, 60) || "Untitled room", ttl));
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="landing">
      <header className="landing-top">
        <span className="wordmark">whoami</span>
        <button type="button" className="you" onClick={() => setEditing(true)}>
          <span className="perch"><Critter look={profile.look} size={30} /></span>
          <span><i>You're </i>{profile.name}</span>
        </button>
        <LightSwitch />
      </header>

      <main>
        <div className="pitch">
          <p className="prompt">whoami</p>
          <h1><Scramble text="nobody" duration={900} /><span className="cursor" aria-hidden="true" /></h1>
          <p className="about">
            Encrypted chat rooms with no accounts. Send someone the link and start talking. Only people with the link can read
            it, and everything deletes itself when you say so.
          </p>
          {saved.length > 0 && (
            <nav className="recent" aria-label="Your rooms">
              <span>Go back to</span>
              {saved.slice(0, 4).map((room) => (
                <a key={room.id} href={roomPath(room.id, room.key)} onClick={(event) => {
                  event.preventDefault();
                  navigate(roomPath(room.id, room.key));
                }}>
                  {room.name || "Unnamed room"}
                </a>
              ))}
            </nav>
          )}
        </div>

        <form className="starter" onSubmit={start}>
          <label htmlFor="room-name">Name your room</label>
          <input
            id="room-name"
            value={name}
            maxLength={60}
            placeholder="Friday plans"
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
          />
          <fieldset>
            <legend>Messages vanish after</legend>
            <div className="lifetimes">
              {LIFETIMES.map((seconds) => (
                <label key={seconds}>
                  <input type="radio" name="ttl" checked={ttl === seconds} onChange={() => setTtl(seconds)} />
                  <span>{duration(seconds)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="button" disabled={busy}>{busy ? "Starting" : "Start a private room"}</button>
          {error && <p className="problem" role="alert">{error}</p>}
          <p className="or">
            Or{" "}
            <a href="/lobby" onClick={(event) => {
              event.preventDefault();
              navigate("/lobby");
            }}>
              step into the lobby
            </a>
            {lobby > 0 ? `, ${lobby === 1 ? "someone's" : `${lobby} people are`} in there now.` : " and talk to whoever's around."}
          </p>
        </form>
      </main>

      <Crowd polite={typing || busy} />
      {editing && <MeDialog onClose={() => setEditing(false)} />}
    </div>
  );
}
