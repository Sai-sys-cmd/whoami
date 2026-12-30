import { Copy, Pencil, Reply, SmilePlus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { Picture } from "../lib/content.ts";
import { clock, duration, isJustEmoji, nameList } from "../lib/format.ts";
import type { ChatMessage, RoomClient, RoomState } from "../lib/room-client.ts";
import { Critter } from "./Critter.tsx";
import { EmojiPicker } from "./EmojiPicker.tsx";
import { RichText } from "./RichText.tsx";
import { Scramble } from "./Scramble.tsx";

const QUICK = ["👍", "😂", "❤️", "👀"];

interface Props {
  client: RoomClient;
  message: ChatMessage;
  state: RoomState;
  /** undefined: not a reply. null: a reply to something that isn't here anymore */
  quoted: ChatMessage | null | undefined;
  first: boolean;
  last: boolean;
  active: boolean;
  onActive: (nonce: string | null) => void;
  onJump: (seq: number) => void;
  onReply: (message: ChatMessage) => void;
  onEdit: (message: ChatMessage) => void;
}

export function Message({ client, message, state, quoted, first, last, active, onActive, onJump, onReply, onEdit }: Props) {
  const { me, room, admin } = state;
  const { seq, uid, content, kind, reactions, failed } = message;
  const [picking, setPicking] = useState<Element | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [decrypting, setDecrypting] = useState(message.fresh);
  const decrypted = useCallback(() => setDecrypting(false), []);
  const closePicker = useCallback(() => setPicking(null), []);

  const mine = uid === me;
  const profile = client.profile(uid);
  const person = state.people.find((other) => other.uid === uid);
  const text = content?.text ?? "";
  const names = (uids: string[]) => nameList(uids.map((id) => (id === me ? "you" : client.profile(id).name)), 6);
  const left = room ? duration((message.at + room.ttl * 1000 - client.now()) / 1000) : "";

  return (
    <li
      className="message"
      data-seq={seq}
      data-mine={mine || undefined}
      data-first={first || undefined}
      data-last={last || undefined}
      data-active={active || picking !== null || undefined}
      style={{ "--c": `var(--critter-${profile.look.color})` } as CSSProperties}
    >
      {first && !mine && (
        <div className="byline">
          <span className="perch"><Critter look={profile.look} closed={!person?.here} size={36} /></span>
          <b>{profile.name}</b>
          <time dateTime={new Date(message.at).toISOString()}>{clock(message.at)}</time>
        </div>
      )}

      <div className="bubble-row">
        <div
          className="bubble"
          data-kind={kind}
          data-big={(kind === "text" && !quoted && isJustEmoji(text)) || undefined}
          data-pending={(seq === null && !failed) || undefined}
          title={`${clock(message.at)}, vanishes in ${left}`}
          onClick={(event) => {
            // on a phone there's no hovering, so a tap brings up the buttons
            if (!matchMedia("(hover: none)").matches || (event.target as Element).closest("a, button")) return;
            onActive(active ? null : message.nonce);
          }}
        >
          {quoted !== undefined && (
            <button type="button" className="quote" disabled={!quoted?.content} onClick={() => quoted?.seq && onJump(quoted.seq)}>
              {quoted?.content ? (
                <><b>{quoted.uid === me ? "You" : client.profile(quoted.uid).name}</b><span>{quoted.content.text || "Picture"}</span></>
              ) : (
                <span>{quoted === null ? "An older message" : "A deleted message"}</span>
              )}
            </button>
          )}
          {!content && <p className="faint">This one can't be unlocked.</p>}
          {content?.picture && <PictureView client={client} id={message.image ?? message.nonce} picture={content.picture} alt={text || "Picture"} />}
          {content?.options ? (
            <Poll client={client} message={message} me={me} question={text} options={content.options} names={names} />
          ) : (
            text && <div className="text">{decrypting ? <Scramble text={text} onDone={decrypted} /> : <RichText text={text} />}</div>
          )}
          {message.edited && <small className="edited">edited</small>}
        </div>

        {seq !== null && (
          <div className="actions" role="toolbar" aria-label={`Actions for ${mine ? "your" : `${profile.name}'s`} message`}>
            {QUICK.map((emoji) => (
              <button key={emoji} type="button" className="quick" aria-label={`React with ${emoji}`} onClick={() => {
                client.react(seq, emoji);
                onActive(null);
              }}>
                {emoji}
              </button>
            ))}
            <button type="button" aria-label="Pick another reaction" onClick={(event) => setPicking(event.currentTarget)}><SmilePlus /></button>
            <button type="button" aria-label="Reply" onClick={() => {
              onReply(message);
              onActive(null);
            }}><Reply /></button>
            {text && <button type="button" aria-label="Copy the text" onClick={() => {
              void navigator.clipboard.writeText(text).then(() => client.notice("Copied."));
              onActive(null);
            }}><Copy /></button>}
            {mine && kind !== "poll" && <button type="button" aria-label="Edit" onClick={() => {
              onEdit(message);
              onActive(null);
            }}><Pencil /></button>}
            {(mine || admin || me === room?.owner) && (
              <button
                type="button"
                className="delete"
                data-sure={deleting || undefined}
                aria-label={deleting ? "Yes, delete it" : "Delete"}
                onBlur={() => setDeleting(false)}
                onClick={() => (deleting ? client.delete(seq) : setDeleting(true))}
              >
                <Trash2 />{deleting && "Delete?"}
              </button>
            )}
            {picking && <EmojiPicker anchor={picking} onClose={closePicker} onPick={(emoji) => {
              client.react(seq, emoji);
              setPicking(null);
              onActive(null);
            }} />}
          </div>
        )}
      </div>

      {Object.keys(reactions).length > 0 && (
        <div className="reactions">
          {Object.entries(reactions).map(([emoji, uids]) => (
            <button
              key={emoji}
              type="button"
              aria-pressed={uids.includes(me)}
              aria-label={`${emoji} from ${names(uids)}`}
              title={names(uids)}
              onClick={() => client.react(seq!, emoji)}
            >
              {emoji} <span>{uids.length}</span>
            </button>
          ))}
        </div>
      )}

      {failed && (
        <p className="failed" role="alert">
          {failed} <button type="button" onClick={() => client.retry(message.nonce)}>Try again</button>
          <button type="button" onClick={() => client.discard(message.nonce)}>Throw it away</button>
        </p>
      )}
    </li>
  );
}

function PictureView({ client, id, picture, alt }: { client: RoomClient; id: string; picture: Picture; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    let current = true;
    client.picture(id, picture.type).then(
      (found) => current && setUrl(found),
      () => current && setGone(true),
    );
    return () => void (current = false);
  }, [client, id, picture.type]);

  // the size came with the message, so the space is saved and nothing jumps when it loads
  const style = { aspectRatio: `${picture.width} / ${picture.height}`, width: Math.min(picture.width, 380, (picture.width / picture.height) * 420) };
  if (gone) return <div className="picture faint" style={style}>This picture is gone</div>;
  return (
    <a className="picture" style={style} href={url ?? undefined} target="_blank" rel="noreferrer">
      {url && <img src={url} alt={alt} />}
    </a>
  );
}

interface PollProps {
  client: RoomClient;
  message: ChatMessage;
  me: string;
  question: string;
  options: string[];
  names: (uids: string[]) => string;
}

function Poll({ client, message, me, question, options, names }: PollProps) {
  const votes = Object.entries(message.votes).filter(([, choice]) => choice < options.length);
  return (
    <div className="poll">
      <strong>{question}</strong>
      {options.map((option, index) => {
        const voters = votes.filter(([, choice]) => choice === index).map(([uid]) => uid);
        const share = votes.length ? Math.round((voters.length / votes.length) * 100) : 0;
        const chosen = voters.includes(me);
        return (
          <button
            key={index}
            type="button"
            aria-pressed={chosen}
            disabled={message.seq === null}
            title={names(voters)}
            style={{ "--share": `${share}%` } as CSSProperties}
            onClick={() => client.vote(message.seq!, chosen ? null : index)}
          >
            <span>{option}</span><span>{share}%</span>
          </button>
        );
      })}
      <small>{votes.length === 1 ? "1 vote" : `${votes.length} votes`}</small>
    </div>
  );
}
