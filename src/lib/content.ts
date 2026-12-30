import { LIMITS } from "../../shared/protocol.ts";

// What's inside a message once it's decrypted. The server can't check any of this, it only sees
// scrambled text, so everything that arrives gets checked here before it's shown.

export interface Look {
  color: number;
  shape: number;
  eyes: number;
}

export interface Profile {
  name: string;
  look: Look;
}

export interface Picture {
  width: number;
  height: number;
  type: string;
}

export interface Content {
  text: string;
  picture?: Picture;
  options?: string[];
}

export const COLORS = 10;
export const SHAPES = 6;
export const EYES = 4;
export const NAME_MAX = 24;

// svg is missing on purpose, it can carry scripts
const PICTURE_TYPES = ["image/webp", "image/jpeg", "image/png", "image/gif"];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const pick = (value: unknown, count: number) => (Number.isInteger(value) ? Math.abs(value as number) % count : 0);

/** One line, no control characters and no piles of accents climbing out of the message. */
export const cleanName = (name: string) =>
  name
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX);

export function readProfile(value: unknown): Profile {
  const profile = isObject(value) ? value : {};
  const look = isObject(profile.look) ? profile.look : {};
  return {
    name: (typeof profile.name === "string" && cleanName(profile.name)) || "Nobody",
    look: { color: pick(look.color, COLORS), shape: pick(look.shape, SHAPES), eyes: pick(look.eyes, EYES) },
  };
}

export function readContent(value: unknown): Content | null {
  if (!isObject(value) || typeof value.text !== "string") return null;
  const content: Content = { text: value.text.slice(0, LIMITS.text) };

  const picture = value.picture;
  if (isObject(picture) && PICTURE_TYPES.includes(picture.type as string)) {
    const size = (n: unknown) => Math.min(Math.max(Number(n) || 1, 1), 10_000);
    content.picture = { width: size(picture.width), height: size(picture.height), type: picture.type as string };
  }
  if (Array.isArray(value.options)) {
    content.options = value.options.slice(0, LIMITS.pollOptions).map((option) => String(option).slice(0, 100));
  }
  return content;
}
