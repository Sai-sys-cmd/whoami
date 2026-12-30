import { COLORS, EYES, readProfile, SHAPES, type Profile } from "./content.ts";
import { randomText } from "./crypto.ts";
import { savedStore } from "./store.ts";

const MOODS = [
  "Sleepy", "Quiet", "Midnight", "Sneaky", "Dizzy", "Grumpy", "Lucky", "Shy", "Velvet", "Restless", "Foggy", "Crooked",
  "Gentle", "Hidden", "Jumpy", "Lost", "Mellow", "Nosy", "Rusty", "Silent", "Tiny", "Wandering", "Wide Awake", "Soft",
];
// all of them are up at night
const CREATURES = [
  "Moth", "Owl", "Raccoon", "Possum", "Bat", "Badger", "Gecko", "Hedgehog", "Firefly", "Fox", "Lemur", "Kiwi",
  "Tarsier", "Cricket", "Toad", "Loris", "Skunk", "Civet", "Genet", "Bilby", "Nightjar", "Porcupine", "Coyote", "Newt",
];

const anyOf = (count: number) => crypto.getRandomValues(new Uint32Array(1))[0] % count;

export const randomName = () => `${MOODS[anyOf(MOODS.length)]} ${CREATURES[anyOf(CREATURES.length)]}`;
export const randomLook = () => ({ color: anyOf(COLORS), shape: anyOf(SHAPES), eyes: anyOf(EYES) });

interface Me {
  secret: string;
  profile: Profile;
}

/**
 * Who you are in this browser. The secret is what proves it's you when you come back. The server
 * hashes it with the room's id and only ever shows other people that hash.
 */
export const me = savedStore<Me>("me", (saved) => {
  const old = saved as Partial<Me> | null;
  return {
    secret: typeof old?.secret === "string" && old.secret.length >= 16 ? old.secret : randomText(24),
    profile: old?.profile ? readProfile(old.profile) : { name: randomName(), look: randomLook() },
  };
});
me.save();
