import { useEffect, useRef, useState } from "react";

const NOISE = "!<>-_\\/[]{}=+*^?#%&$01";
const noise = () => NOISE[Math.floor(Math.random() * NOISE.length)];

/** Scrambled text that settles into the real thing, left to right. Screen readers only get the real thing. */
export function Scramble({ text, duration = 450, onDone }: { text: string; duration?: number; onDone?: () => void }) {
  const [solved, setSolved] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let frame = 0;
    const finish = () => {
      setSolved(text.length);
      done.current?.();
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
    const start = performance.now();
    const step = (now: number) => {
      const progress = (now - start) / duration;
      if (progress >= 1) return finish();
      setSolved(Math.floor(progress * text.length));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // a tab in the background gets no frames, and nobody should come back to gibberish
    const fallback = setTimeout(finish, duration + 200);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(fallback);
    };
  }, [text, duration]);

  if (solved >= text.length) return text;
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.slice(0, solved)}
        <span className="noise">{text.slice(solved).replace(/\S/gu, noise)}</span>
      </span>
    </>
  );
}
