import { faceOf } from "../faces";
import { useStore } from "../store";
import Avatar, { type AvatarSize } from "./beyond/primitives/avatar";

function DrawnFace({ name }: { name: string }) {
  const { colors, rows } = faceOf(name);
  return (
    <svg viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden>
      {rows.flatMap((row, y) =>
        [...row.matchAll(/(.)\1*/g)].map(({ 0: run, 1: color, index }) => (
          <rect key={`${index} ${y}`} x={index} y={y} width={run.length} height={1} fill={colors[color]} />
        )),
      )}
    </svg>
  );
}

export default function PlayerFace({ name, src, size = "sm" }: { name: string; src?: string | null; size?: AvatarSize }) {
  const on = useStore((s) => s.skins);
  // A new one once that changes: it would not try an address again that failed.
  return <Avatar key={String(on)} className="playerFace" src={(on && src) || undefined} shape="rounded" size={size} decorative placeholder={<DrawnFace name={name} />} />;
}
