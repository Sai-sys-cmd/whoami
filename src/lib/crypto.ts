// Private rooms are encrypted in the browser with AES-GCM. The key lives after the # in the room's
// link, and browsers never send that part to a server. In the lobby there's no key and `seal` just
// writes JSON.

const IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64url(text: string) {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export const randomText = (bytes: number) => toBase64url(crypto.getRandomValues(new Uint8Array(bytes)));

export const makeKey = () => randomText(16);

/** Null when the text isn't a key, like a link that got cut off when it was copied. */
export async function readKey(text: string) {
  try {
    const raw = fromBase64url(text);
    if (raw.length !== 16) return null;
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  } catch {
    return null;
  }
}

export async function sealBytes(key: CryptoKey, data: BufferSource) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return out;
}

export async function openBytes(key: CryptoKey, data: Uint8Array<ArrayBuffer>) {
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, IV_BYTES) }, key, data.slice(IV_BYTES));
}

export async function seal(key: CryptoKey | null, value: unknown) {
  const text = JSON.stringify(value);
  return key ? toBase64url(await sealBytes(key, encoder.encode(text))) : text;
}

/** Null when it can't be read: wrong key, tampered with, or not JSON. */
export async function open(key: CryptoKey | null, sealed: string): Promise<unknown> {
  try {
    return JSON.parse(key ? decoder.decode(await openBytes(key, fromBase64url(sealed))) : sealed);
  } catch {
    return null;
  }
}
