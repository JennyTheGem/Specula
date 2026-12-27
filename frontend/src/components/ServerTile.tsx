import type { CSSProperties } from "react";

import { drawnAccent } from "../accent";
import type { Server } from "../api";
import Avatar, { type AvatarProps } from "./beyond/primitives/avatar";

type Props = { server: Pick<Server, "name" | "accent"> } & Pick<AvatarProps, "size" | "status">;

/** A server's letters, in its own colour if it has one. */
export default function ServerTile({ server: { name, accent }, ...rest }: Props) {
  const own = accent ? { className: "serverTile", style: { "--bey-avatar-tone": drawnAccent(accent) } as CSSProperties } : undefined;
  return <Avatar name={name} shape="rounded" decorative {...own} {...rest} />;
}
