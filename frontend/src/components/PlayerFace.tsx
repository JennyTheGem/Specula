import { faceOf } from "../faces";
import Avatar from "./beyond/primitives/avatar";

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

export default function PlayerFace({ name, src }: { name: string; src?: string | null }) {
  return <Avatar src={src ?? undefined} shape="rounded" size="sm" decorative placeholder={<DrawnFace name={name} />} />;
}
