import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

interface Emoji {
  unicode: string;
  label: string;
  tags?: string[];
  group?: number;
  order?: number;
}

const GROUPS: [number, string][] = [
  [0, "Faces"],
  [1, "People"],
  [3, "Animals and nature"],
  [4, "Food and drink"],
  [5, "Places"],
  [6, "Activities"],
  [7, "Objects"],
  [8, "Symbols"],
  [9, "Flags"],
];

/**
 * Emoji newer than the device's font show up as an empty box, or as two emoji side by side. Both
 * come out a different width than a normal one.
 */
function drawable() {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = "16px sans-serif";
  const normal = context.measureText("😀").width;
  return (emoji: Emoji) => {
    const width = context.measureText(emoji.unicode).width / normal;
    return width > 0.9 && width < 1.25;
  };
}

let loading: Promise<Emoji[]> | undefined;
// a couple thousand emoji is a lot of data, so it's only fetched the first time someone opens this
const loadEmoji = () =>
  (loading ??= import("emojibase-data/en/compact.json").then(({ default: all }) =>
    (all as Emoji[]).filter((emoji) => emoji.group !== undefined).filter(drawable()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
  ));

interface Props {
  onPick: (emoji: string) => void;
  onClose: () => void;
  /** Open next to this button, on top of everything, on whichever side has room. */
  anchor?: Element | null;
}

const WIDTH = 344;
const HEIGHT = 330;

function placeBy(anchor: Element): CSSProperties {
  const box = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(box.left, innerWidth - WIDTH - 8));
  const below = box.bottom + 8;
  const top = below + HEIGHT < innerHeight ? below : Math.max(8, box.top - HEIGHT - 8);
  return { position: "fixed", inset: `${top}px auto auto ${left}px` };
}

export function EmojiPicker({ onPick, onClose, anchor }: Props) {
  const [place] = useState(() => (anchor ? placeBy(anchor) : undefined));
  const [all, setAll] = useState<Emoji[] | null>(null);
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadEmoji().then(setAll, () => setAll([]));
    const outside = (event: PointerEvent) => !ref.current?.contains(event.target as Node) && onClose();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    // next tick, or the click that opened it would close it again
    const timer = setTimeout(() => document.addEventListener("pointerdown", outside));
    document.addEventListener("keydown", escape, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [onClose]);

  const sections = useMemo((): [string, Emoji[]][] => {
    if (!all) return [];
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return GROUPS.map(([group, name]) => [name, all.filter((emoji) => emoji.group === group)]);
    const found = all.filter((emoji) => {
      const text = `${emoji.label} ${emoji.tags?.join(" ") ?? ""}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    return [[found.length ? "Found" : "Nothing by that name", found.slice(0, 120)]];
  }, [all, search]);

  const picker = (
    <div className="emoji-picker" ref={ref} style={place} role="dialog" aria-label="Pick an emoji">
      <input
        type="search"
        placeholder="Search emoji"
        aria-label="Search emoji"
        value={search}
        autoFocus={matchMedia("(hover: hover)").matches}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="emoji-scroll">
        {!all && <p className="faint">Loading</p>}
        {sections.map(([name, list]) => (
          <section key={name}>
            <h3>{name}</h3>
            <div className="emoji-grid">
              {list.map((emoji) => (
                <button key={emoji.unicode} type="button" title={emoji.label} aria-label={emoji.label} onClick={() => onPick(emoji.unicode)}>
                  {emoji.unicode}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
  return anchor ? createPortal(picker, document.body) : picker;
}
