import { type CSSProperties, useEffect, useState } from "react";

import { isServerIcon } from "../../../shared/serverIcon.ts";
import { drawnAccent } from "../accent";
import type { Server } from "../api";
import Avatar, { type AvatarProps } from "./beyond/primitives/avatar";
import { cx } from "./beyond/utils";

type Props = { server: Pick<Server, "name" | "accent" | "icon"> } & Pick<AvatarProps, "size" | "status">;

/** From our own backend, or the picture itself in the sample. Nothing else gets into the page. */
const isAddress = (icon: string) => icon.startsWith("/api/") || isServerIcon(icon);

const AGAIN = 15_000;

/** A server's Minecraft icon. Without one that loads its letters, in its own colour if it has one. */
export default function ServerTile({ server: { name, accent, icon }, ...rest }: Props) {
  const src = icon && isAddress(icon) ? icon : undefined;
  const [failed, setFailed] = useState<string>();
  const [loads, setLoads] = useState(0);

  // The backend was gone for a moment: the letters stay until the picture is there. The avatar only forgets a failed one with a new key.
  useEffect(() => {
    if (!src?.startsWith("/api/") || failed !== src) return;
    let over = false;
    const timer = setInterval(() => {
      const picture = new Image();
      picture.onload = () => {
        if (over) return;
        setFailed(undefined);
        setLoads((count) => count + 1);
      };
      picture.src = src;
    }, AGAIN);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [src, failed]);

  const style = accent ? ({ "--bey-avatar-tone": drawnAccent(accent) } as CSSProperties) : undefined;
  return <Avatar key={loads} onErrorCapture={() => setFailed(src)} name={name} src={src} shape="rounded" decorative className={cx(accent && "serverTile", src && "iconTile")} style={style} {...rest} />;
}
