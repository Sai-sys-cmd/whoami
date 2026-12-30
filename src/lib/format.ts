// Turns what someone typed into something React can render. It returns plain data and never HTML,
// so a message can't sneak a script onto the page.

export type Piece =
  | string
  | { type: "bold" | "italic" | "strike" | "spoiler"; children: Piece[] }
  | { type: "code" | "block"; text: string }
  | { type: "link"; url: string };

const INLINE = new RegExp(
  [
    "(?<link>https?:\\/\\/[^\\s<>\"]+)",
    "`(?<code>[^`\\n]+)`",
    "\\*\\*(?<bold>[^\\n]+?)\\*\\*",
    "\\|\\|(?<spoiler>[^\\n]+?)\\|\\|",
    "~~(?<strike>[^\\n]+?)~~",
    "(?<![\\w*])\\*(?<star>[^\\s*](?:[^*\\n]*[^\\s*])?)\\*(?![\\w*])",
    "(?<!\\w)_(?<under>[^\\s_](?:[^_\\n]*[^\\s_])?)_(?!\\w)",
  ].join("|"),
  "g",
);

/** "(see https://example.com/a)." shouldn't put the ")." in the link, but "/wiki/Eye_(film)" keeps its bracket. */
function trimLink(url: string) {
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1];
    const link = url.slice(0, end);
    if (/[.,!?;:'*_~|]/.test(last)) end--;
    else if (last === ")" && link.split(")").length > link.split("(").length) end--;
    else break;
  }
  return url.slice(0, end);
}

function parseInline(text: string): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index < from) continue;
    const { link, code, bold, spoiler, strike, star, under } = match.groups!;
    let end = match.index + match[0].length;
    let piece: Piece;
    if (link) {
      const url = trimLink(link);
      if (!URL.canParse(url)) continue;
      end = match.index + url.length;
      piece = { type: "link", url };
    } else if (code) piece = { type: "code", text: code };
    else if (bold) piece = { type: "bold", children: parseInline(bold) };
    else if (spoiler) piece = { type: "spoiler", children: parseInline(spoiler) };
    else if (strike) piece = { type: "strike", children: parseInline(strike) };
    else piece = { type: "italic", children: parseInline(star ?? under) };

    if (match.index > from) pieces.push(text.slice(from, match.index));
    pieces.push(piece);
    from = end;
  }
  if (from < text.length) pieces.push(text.slice(from));
  return pieces;
}

export function parse(text: string): Piece[] {
  return text.split(/```(?:\w*\n)?([\s\S]+?)```/).flatMap((part, index): Piece[] => {
    if (index % 2) return [{ type: "block", text: part.replace(/\n$/, "") }];
    return part ? parseInline(part) : [];
  });
}

/** One to three emoji and nothing else, which get shown big. */
export const isJustEmoji = (text: string) => /^(?:\p{RGI_Emoji}\s*){1,3}$/v.test(text.trim());

const UNITS: [number, string][] = [
  [30 * 86400, "month"],
  [7 * 86400, "week"],
  [86400, "day"],
  [3600, "hour"],
  [60, "minute"],
];

/** 3600 → "1 hour". Rounds down, so it never promises more time than there is. */
export function duration(seconds: number) {
  for (const [size, unit] of UNITS) {
    const count = Math.floor(seconds / size);
    if (count >= 1) return `${count} ${unit}${count > 1 ? "s" : ""}`;
  }
  return "under a minute";
}

export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function dayLabel(at: number, now = Date.now()) {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return new Date(at).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

/** "Ana", "Ana and Ben", "Ana, Ben and 3 others" */
export function nameList(names: string[], max = 3) {
  if (names.length <= 1) return names[0] ?? "";
  const shown = names.length > max ? names.slice(0, max - 1) : names.slice(0, -1);
  const rest = names.length > max ? `${names.length - shown.length} others` : names.at(-1);
  return `${shown.join(", ")} and ${rest}`;
}
