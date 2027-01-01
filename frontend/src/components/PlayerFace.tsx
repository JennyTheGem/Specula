import { useEffect, useState } from "react";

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

/** So long until a face that was not there is looked for again, each up to twice as long: a long list does not ask all at once. */
const PAUSES = [3000, 10_000, 30_000];

/** The skin of someone new is fetched only once they are there. It is looked for apart from the Avatar, which would shimmer each time. */
function Face({ name, src, size }: { name: string; src?: string; size: AvatarSize }) {
  const [state, setState] = useState<"first" | "missing" | "found">("first");
  useEffect(() => {
    if (state !== "missing" || !src) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      clearTimeout(timer);
      if (document.hidden || tries >= PAUSES.length) return;
      timer = setTimeout(() => {
        tries++;
        const picture = new Image();
        picture.onload = () => setState("found");
        picture.onerror = wait;
        picture.src = src;
      }, PAUSES[tries] * (1 + Math.random()));
    };
    wait();
    document.addEventListener("visibilitychange", wait);
    return () => {
      tries = PAUSES.length;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wait);
    };
  }, [state, src]);
  // A new one once it is found: it would not try an address again that failed.
  return <Avatar key={String(state === "found")} className="playerFace" src={src} onError={() => setState((now) => (now === "first" ? "missing" : now))} shape="rounded" size={size} decorative placeholder={<DrawnFace name={name} />} />;
}

export default function PlayerFace({ name, src, size = "sm" }: { name: string; src?: string | null; size?: AvatarSize }) {
  const address = useStore((s) => (s.skins && src) || undefined);
  return <Face key={address} name={name} src={address} size={size} />;
}
