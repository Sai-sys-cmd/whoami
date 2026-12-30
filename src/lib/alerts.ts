import { savedStore } from "./store.ts";

export const settings = savedStore("settings", (saved) => ({
  sound: true,
  notifications: false,
  ...(saved as { sound?: boolean; notifications?: boolean } | null),
}));

let audio: AudioContext | undefined;

/** Two quick square-wave beeps, like an old terminal. No sound file needed. */
export function blip() {
  if (!settings.get().sound) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const start = audio.currentTime + 0.02;
    for (const [at, pitch] of [[0, 660], [0.08, 990]] as const) {
      const wave = new OscillatorNode(audio, { type: "square", frequency: pitch });
      const gain = new GainNode(audio, { gain: 0 });
      gain.gain.setValueAtTime(0.03, start + at);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.07);
      wave.connect(gain).connect(audio.destination);
      wave.start(start + at);
      wave.stop(start + at + 0.08);
    }
  } catch {
    // no sound is fine
  }
}

export async function askForNotifications() {
  if (!("Notification" in window)) return false;
  const allowed = (await Notification.requestPermission()) === "granted";
  settings.set((now) => ({ ...now, notifications: allowed }));
  return allowed;
}

/** Leaves out what was said, since notifications show up on lock screens and shared screens. */
export function notify(roomName: string, from: string, open: () => void) {
  if (!settings.get().notifications || !("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const note = new Notification(roomName, { body: `${from} said something`, tag: roomName, icon: "/icon-192.png" });
    note.onclick = () => {
      window.focus();
      open();
      note.close();
    };
  } catch {
    // android chrome only allows these from a service worker
  }
}
