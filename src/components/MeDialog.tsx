import { Shuffle } from "lucide-react";
import { useState } from "react";
import { askForNotifications, blip, settings } from "../lib/alerts.ts";
import { cleanName, COLORS, EYES, NAME_MAX, SHAPES, type Look } from "../lib/content.ts";
import { me, randomLook, randomName } from "../lib/me.ts";
import { Critter } from "./Critter.tsx";
import { Dialog } from "./Dialog.tsx";

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

export function MeDialog({ onClose }: { onClose: () => void }) {
  const { profile } = me.get();
  const [name, setName] = useState(profile.name);
  const [look, setLook] = useState(profile.look);
  const { sound, notifications } = settings.use();
  const [blocked, setBlocked] = useState(false);

  const choice = (field: keyof Look, label: string, count: number) => (
    <fieldset>
      <legend>{label}</legend>
      <div className="looks">
        {range(count).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name={field}
              aria-label={`${label} ${value + 1}`}
              checked={look[field] === value}
              onChange={() => setLook({ ...look, [field]: value })}
            />
            <span className="perch"><Critter look={{ ...look, [field]: value }} size={27} /></span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <Dialog title="Who are you?" onClose={onClose}>
      <form
        className="me"
        onSubmit={(event) => {
          event.preventDefault();
          me.set((now) => ({ ...now, profile: { name: cleanName(name) || randomName(), look } }));
          event.currentTarget.closest("dialog")!.close();
        }}
      >
        <div className="me-preview">
          <span className="perch"><Critter look={look} size={112} /></span>
          <button type="button" className="button quiet" onClick={() => {
            setName(randomName());
            setLook(randomLook());
          }}>
            <Shuffle /> Be someone else
          </button>
        </div>
        <label>
          Name
          <input value={name} maxLength={NAME_MAX} autoComplete="off" onChange={(event) => setName(event.target.value)} />
        </label>
        {choice("color", "Color", COLORS)}
        {choice("shape", "Shape", SHAPES)}
        {choice("eyes", "Eyes", EYES)}

        <fieldset className="toggles">
          <legend>When you're looking away</legend>
          <label>
            <input type="checkbox" checked={sound} onChange={(event) => {
              settings.set((now) => ({ ...now, sound: event.target.checked }));
              blip();
            }} />
            Play a sound for new messages
          </label>
          <label>
            <input type="checkbox" checked={notifications} onChange={async (event) => {
              if (event.target.checked) setBlocked(!(await askForNotifications()));
              else settings.set((now) => ({ ...now, notifications: false }));
            }} />
            Show a notification, without what it says
          </label>
          {blocked && <p className="problem">Your browser is blocking notifications for this site. You can allow them in its site settings.</p>}
        </fieldset>
        <button type="submit" className="button">Save</button>
      </form>
    </Dialog>
  );
}
