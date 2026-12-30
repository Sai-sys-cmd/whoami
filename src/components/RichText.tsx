import { useMemo, useState, type ReactNode } from "react";
import { parse, type Piece } from "../lib/format.ts";

function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  if (shown) return <span className="spoiler" data-shown>{children}</span>;
  return (
    <button type="button" className="spoiler" aria-label="Hidden text, show it" onClick={() => setShown(true)}>
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

function show(piece: Piece, key: number): ReactNode {
  if (typeof piece === "string") return piece;
  switch (piece.type) {
    case "bold":
      return <strong key={key}>{piece.children.map(show)}</strong>;
    case "italic":
      return <em key={key}>{piece.children.map(show)}</em>;
    case "strike":
      return <s key={key}>{piece.children.map(show)}</s>;
    case "spoiler":
      return <Spoiler key={key}>{piece.children.map(show)}</Spoiler>;
    case "code":
      return <code key={key}>{piece.text}</code>;
    case "block":
      return <pre key={key}><code>{piece.text}</code></pre>;
    case "link":
      return (
        <a key={key} href={piece.url} target="_blank" rel="noopener noreferrer nofollow">
          {piece.url.replace(/^https?:\/\/(www\.)?/, "")}
        </a>
      );
  }
}

export function RichText({ text }: { text: string }) {
  return useMemo(() => parse(text).map(show), [text]);
}
