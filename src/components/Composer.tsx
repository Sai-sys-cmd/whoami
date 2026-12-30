import { BarChart3, ImagePlus, SendHorizontal, Smile, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { LIMITS, LOBBY } from "../../shared/protocol.ts";
import { nameList } from "../lib/format.ts";
import { useRoomState, type ChatMessage, type RoomClient } from "../lib/room-client.ts";
import { Critter } from "./Critter.tsx";
import { EmojiPicker } from "./EmojiPicker.tsx";
import { PollDialog } from "./PollDialog.tsx";

const LEDGE = 12; // how many fit along the top before it says "+3"

interface Props {
  client: RoomClient;
  input: RefObject<HTMLTextAreaElement | null>;
  replyTo: ChatMessage | null;
  editing: ChatMessage | null;
  dropped: File | null;
  onDone: () => void;
  onTakeDropped: () => void;
  onEdit: (message: ChatMessage) => void;
  onPeople: () => void;
}

// what you were in the middle of writing in each room, so switching rooms doesn't lose it
const unsent = new Map<string, string>();

export function Composer({ client, input, replyTo, editing, dropped, onDone, onTakeDropped, onEdit, onPeople }: Props) {
  const state = useRoomState(client);
  const [text, setText] = useState(unsent.get(client.id) ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [picking, setPicking] = useState(false);
  const [polling, setPolling] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const closePicker = useCallback(() => setPicking(false), []);
  const closePoll = useCallback(() => setPolling(false), []);

  const others = state.people.filter((person) => person.uid !== state.me);
  const typing = state.typing.map((uid) => client.profile(uid).name);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  useEffect(() => {
    if (!editing) unsent.set(client.id, text);
  }, [text, editing, client]);

  useEffect(() => {
    if (!editing) return;
    setText(editing.content?.text ?? "");
    return () => setText(unsent.get(client.id) ?? "");
  }, [editing, client]);

  useEffect(() => {
    if (!dropped) return;
    setFile(dropped);
    onTakeDropped();
    input.current?.focus();
  }, [dropped, onTakeDropped, input]);

  // grows with what you write, up to the max height in the css
  useLayoutEffect(() => {
    const box = input.current!;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [text, input]);

  const ready = text.trim() !== "" || (file !== null && !editing);

  function submit() {
    const written = text.trim();
    if (!ready) return;
    const key = written.match(/^\/admin (\S+)$/)?.[1];
    if (key) client.becomeAdmin(key);
    else if (editing) {
      if (written !== editing.content?.text) void client.edit(editing, written);
    } else {
      client.say({ text: written }, { replyTo: replyTo?.seq, picture: file ?? undefined }).catch((error: Error) => client.notice(error.message));
      setFile(null);
    }
    if (!editing) unsent.delete(client.id);
    setText("");
    onDone();
    input.current?.focus();
  }

  function insert(emoji: string) {
    const box = input.current!;
    const at = box.selectionStart;
    setText(text.slice(0, at) + emoji + text.slice(box.selectionEnd));
    requestAnimationFrame(() => box.setSelectionRange(at + emoji.length, at + emoji.length));
  }

  return (
    <div className="composer">
      <div className="ledge">
        <button type="button" className="ledge-people" aria-label={`${others.length} others in here, see everyone`} onClick={onPeople}>
          {others.slice(0, LEDGE).map((person) => {
            const profile = client.profile(person.uid);
            const isTyping = state.typing.includes(person.uid);
            return (
              <span
                key={person.uid}
                title={`${profile.name}${isTyping ? ", typing" : person.here ? "" : ", looking away"}`}
                data-mood={isTyping ? "typing" : person.here ? "here" : "away"}
              >
                <Critter look={profile.look} closed={!person.here && !isTyping} size={34} />
              </span>
            );
          })}
          {others.length > LEDGE && <b>+{others.length - LEDGE}</b>}
        </button>
        <p aria-live="polite">{typing.length > 0 && `${nameList(typing, 2)} ${typing.length === 1 ? "is" : "are"} typing`}</p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {(replyTo || editing) && (
          <div className="context">
            <p>
              <b>{editing ? "Editing your message" : `Replying to ${replyTo!.uid === state.me ? "yourself" : client.profile(replyTo!.uid).name}`}</b>
              {replyTo && <span>{replyTo.content?.text || "Picture"}</span>}
            </p>
            <button type="button" className="icon-button" aria-label={editing ? "Stop editing" : "Don't reply"} onClick={onDone}><X /></button>
          </div>
        )}
        {preview && !editing && (
          <div className="attached">
            <img src={preview} alt="The picture you're about to send" />
            <button type="button" className="icon-button" aria-label="Remove the picture" onClick={() => setFile(null)}><X /></button>
          </div>
        )}
        <div className="write">
          {client.id !== LOBBY && (
            <>
              <input ref={chooser} type="file" accept="image/*" hidden onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                event.target.value = "";
              }} />
              <button type="button" className="icon-button" aria-label="Add a picture" onClick={() => chooser.current!.click()}><ImagePlus /></button>
            </>
          )}
          <button type="button" className="icon-button" aria-label="Ask a poll" onClick={() => setPolling(true)}><BarChart3 /></button>
          <textarea
            ref={input}
            rows={1}
            value={text}
            maxLength={LIMITS.text}
            placeholder={file ? "Say something about it" : "Say something"}
            aria-label="Message"
            enterKeyHint="send"
            onChange={(event) => {
              setText(event.target.value);
              if (!editing) client.typing(event.target.value.trim() !== "" && !event.target.value.startsWith("/"));
            }}
            onBlur={() => client.typing(false)}
            onPaste={(event) => {
              const pasted = [...event.clipboardData.files].find((item) => item.type.startsWith("image/"));
              if (!pasted || client.id === LOBBY) return;
              event.preventDefault();
              setFile(pasted);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return; // Enter picks a word in Japanese, Chinese and Korean keyboards
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              } else if (event.key === "Escape") {
                onDone();
                setFile(null);
              } else if (event.key === "ArrowUp" && !text && !editing) {
                const mine = state.messages.findLast((message) => message.uid === state.me && message.seq !== null && ["text", "image"].includes(message.kind));
                if (!mine) return;
                event.preventDefault();
                onEdit(mine);
              }
            }}
          />
          <div className="emoji-spot">
            <button type="button" className="icon-button" aria-label="Add an emoji" aria-expanded={picking} onClick={() => setPicking(true)}><Smile /></button>
            {picking && <EmojiPicker onPick={insert} onClose={closePicker} />}
          </div>
          <button type="submit" className="send" aria-label={editing ? "Save the edit" : "Send"} disabled={!ready}><SendHorizontal /></button>
        </div>
      </form>
      {polling && <PollDialog onClose={closePoll} onSend={(question, options) => void client.say({ text: question, options }, { kind: "poll" })} />}
    </div>
  );
}
