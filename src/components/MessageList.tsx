import { ArrowDown } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { dayLabel, nameList } from "../lib/format.ts";
import { useRoomState, type ChatMessage, type RoomClient } from "../lib/room-client.ts";
import { savedRoom } from "../lib/rooms.ts";
import { Message } from "./Message.tsx";

const SAME_BREATH = 5 * 60_000; // messages this close together from one person are shown as one group

interface Props {
  client: RoomClient;
  hidden: boolean;
  jump: { seq: number } | null;
  onJump: (seq: number) => void;
  onReply: (message: ChatMessage) => void;
  onEdit: (message: ChatMessage) => void;
  onInvite: () => void;
}

export function MessageList({ client, hidden, jump, onJump, onReply, onEdit, onInvite }: Props) {
  const state = useRoomState(client);
  const { messages, me, status, more } = state;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);
  const lastTop = useRef(0);
  const before = useRef({ first: 0, height: 0 });
  const [away, setAway] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  // where you left off, fixed when you open the room so the line doesn't run away while you read
  const [leftOff, setLeftOff] = useState(() => savedRoom(client.id)?.seen ?? 0);

  const shown = messages.filter((message) => message.kind !== "gone");
  const bySeq = new Map(messages.map((message) => [message.seq, message]));
  const last = messages.at(-1);
  const seen = savedRoom(client.id)?.seen ?? 0;
  const below = away ? shown.filter((message) => message.seq !== null && message.seq > seen && message.uid !== me).length : 0;

  const toBottom = () => {
    const box = scroller.current!;
    box.scrollTop = box.scrollHeight;
  };

  // older messages get added on top, so push down by however much was added and nothing seems to move
  useLayoutEffect(() => {
    const box = scroller.current!;
    const first = messages[0]?.seq ?? 0;
    if (atBottom.current) toBottom();
    else if (first < before.current.first) box.scrollTop += box.scrollHeight - before.current.height;
    before.current = { first, height: box.scrollHeight };
  }, [messages, hidden]);

  // your own message always brings you back down
  const lastNonce = last?.uid === me ? last.nonce : "";
  const known = useRef(lastNonce);
  useLayoutEffect(() => {
    if (!lastNonce || lastNonce === known.current) return;
    known.current = lastNonce;
    if (last?.seq === null) {
      atBottom.current = true;
      setLeftOff(Infinity);
      toBottom();
    }
  }, [lastNonce, last?.seq]);

  // pictures and the keyboard change the height after the fact
  useEffect(() => {
    const observer = new ResizeObserver(() => atBottom.current && toBottom());
    observer.observe(content.current!);
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const read = () => status === "open" && !document.hidden && !hidden && atBottom.current && client.markRead();
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [messages, status, hidden, away, client]);

  useEffect(() => {
    if (!jump) return;
    const target = content.current?.querySelector(`[data-seq="${jump.seq}"]`);
    if (!target) return client.notice("That message isn't loaded. Scroll up to find it.");
    atBottom.current = false;
    target.scrollIntoView({ block: "center" });
    target.animate([{ backgroundColor: "color-mix(in oklab, var(--glow) 30%, transparent)" }, { backgroundColor: "transparent" }], 1600);
  }, [jump, client]);

  function onScroll() {
    const box = scroller.current!;
    const gap = box.scrollHeight - box.scrollTop - box.clientHeight;
    // only scrolling up counts as leaving the bottom. a new message also makes the gap bigger for a moment
    if (gap < 60) atBottom.current = true;
    else if (box.scrollTop < lastTop.current - 1) atBottom.current = false;
    lastTop.current = box.scrollTop;
    setAway(!atBottom.current);
    if (box.scrollTop < 400) client.loadOlder();
  }

  const lastMine = shown.findLast((message) => message.uid === me && message.seq !== null);
  const readers = lastMine
    ? state.people.filter((person) => person.uid !== me && person.read >= lastMine.seq!).map((person) => client.profile(person.uid).name)
    : [];
  let unreadShown = false;

  return (
    <div className="messages" ref={scroller} onScroll={onScroll} hidden={hidden}>
      {status !== "connecting" && !shown.length && (
        <div className="empty">
          <h2>Nobody's said anything yet</h2>
          <p>{client.state.room?.kind === "public" ? "Say hi. Whoever's around will see it." : "Send someone the link, or write something for them to find."}</p>
          <button type="button" className="button" onClick={onInvite}>Invite someone</button>
        </div>
      )}
      <ol ref={content} aria-label="Messages">
        {more && <li className="faint loading">Loading older messages</li>}
        {shown.map((message, index) => {
          const previous = shown[index - 1];
          const next = shown[index + 1];
          const newDay = !previous || dayLabel(previous.at) !== dayLabel(message.at);
          const unread = !unreadShown && leftOff > 0 && message.seq !== null && message.seq > leftOff && message.uid !== me;
          if (unread) unreadShown = true;
          const together = (a?: ChatMessage, b?: ChatMessage) => !!a && !!b && a.uid === b.uid && b.at - a.at < SAME_BREATH;
          return (
            <Fragment key={message.nonce}>
              {newDay && <li className="divider"><span>{dayLabel(message.at)}</span></li>}
              {unread && <li className="divider new"><span>New since you left</span></li>}
              <Message
                client={client}
                message={message}
                state={state}
                quoted={message.replyTo === null ? undefined : (bySeq.get(message.replyTo) ?? null)}
                first={newDay || unread || !together(previous, message)}
                last={!together(message, next)}
                active={active === message.nonce}
                onActive={setActive}
                onJump={onJump}
                onReply={onReply}
                onEdit={onEdit}
              />
              {message === lastMine && readers.length > 0 && <li className="seen">Seen by {nameList(readers)}</li>}
            </Fragment>
          );
        })}
      </ol>
      {away && (
        <button type="button" className="to-bottom" onClick={() => {
          atBottom.current = true;
          toBottom();
        }}>
          <ArrowDown /> {below ? `${below} new` : "Latest"}
        </button>
      )}
    </div>
  );
}
