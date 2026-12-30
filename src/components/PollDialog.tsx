import { useState } from "react";
import { LIMITS } from "../../shared/protocol.ts";
import { Dialog } from "./Dialog.tsx";

export function PollDialog({ onSend, onClose }: { onSend: (question: string, options: string[]) => void; onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const filled = options.map((option) => option.trim()).filter(Boolean);

  function change(index: number, value: string) {
    const next = options.map((option, i) => (i === index ? value : option));
    // there's always one empty box at the end, until there's no room for more
    if (next.at(-1) && next.length < LIMITS.pollOptions) next.push("");
    setOptions(next);
  }

  return (
    <Dialog title="Ask the room" onClose={onClose}>
      <form
        className="poll-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSend(question.trim(), filled);
          event.currentTarget.closest("dialog")!.close();
        }}
      >
        <label>
          Question
          <input value={question} maxLength={200} placeholder="Where are we eating?" onChange={(event) => setQuestion(event.target.value)} />
        </label>
        <fieldset>
          <legend>Answers</legend>
          {options.map((option, index) => (
            <input
              key={index}
              value={option}
              maxLength={100}
              aria-label={`Answer ${index + 1}`}
              placeholder={["Tacos", "Pizza"][index] ?? "Another one"}
              onChange={(event) => change(index, event.target.value)}
            />
          ))}
        </fieldset>
        <button type="submit" className="button" disabled={!question.trim() || filled.length < 2}>Send poll</button>
      </form>
    </Dialog>
  );
}
