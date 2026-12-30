import type { CSSProperties } from "react";
import type { Look } from "../lib/content.ts";

// Everyone in a room is a daemon: a little pixel creature, mostly just glowing eyes in the dark.
// One character is one pixel. The body is the same for all of them, the top is what makes them different.
const TOPS = [
  // cat
  ["..............", ".#..........#.", ".##........##.", ".###......###.", ".############."],
  // horns
  ["#............#", "##..........##", "##..........##", ".###.####.###.", "..##########.."],
  // round ears
  ["..............", ".###......###.", "#####....#####", "#############.", ".############."],
  // rabbit
  ["..##......##..", "..##......##..", "..##......##..", "..##......##..", "..##########.."],
  // antennas
  [".#..........#.", "..#........#..", "...#......#...", "....######....", "..##########.."],
  // slab
  ["..............", "..............", "..............", "..##########..", ".############."],
];
const BODY_ROWS = 9;

/** Each row becomes as few rectangles as possible. */
const draw = (rows: string[]) =>
  rows.map((row, y) => [...row.matchAll(/#+/g)].map((run) => `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`).join("")).join("");

const BODIES = TOPS.map((top) => `${draw(top)}M1 ${top.length}h12v${BODY_ROWS}H1z`);

// eye and pupil as x, y, width, height, measured from the eye's corner
const EYES = [
  { eye: [0, 0, 3, 3], pupil: [1, 1, 1, 1] },
  { eye: [-0.5, -1, 4, 4], pupil: [0.5, 0, 2, 2] },
  { eye: [0, 0, 3, 3], pupil: [1, 0, 1, 3] },
  { eye: [0, 1, 3, 2], pupil: [1, 1, 1, 1] },
];

const Box = ({ at: [x, y, width, height], ...rest }: { at: number[]; className: string }) => (
  <rect x={x} y={y} width={width} height={height} {...rest} />
);

export function Critter({ look, closed = false, size = 40 }: { look: Look; closed?: boolean; size?: number }) {
  const { eye, pupil } = EYES[look.eyes];
  return (
    <svg
      className="critter"
      data-closed={closed || undefined}
      viewBox="0 0 14 14"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      style={{ "--c": `var(--critter-${look.color})` } as CSSProperties}
      aria-hidden="true"
    >
      <path className="critter-body" d={BODIES[look.shape]} />
      {[3, 8].map((x) => (
        <g key={x} transform={`translate(${x} 7)`}>
          <g className="eye">
            <Box className="eye-glow" at={eye} />
            <Box className="pupil" at={pupil} />
          </g>
          <Box className="shut" at={[0, 1, 3, 1]} />
        </g>
      ))}
    </svg>
  );
}
