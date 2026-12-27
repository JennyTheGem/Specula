import AvatarBase from "./Avatar";
import AvatarGroup from "./AvatarGroup";

// Avatar.Group reads as what it is at the call site, and keeps the pair to one import.
const Avatar = Object.assign(AvatarBase, { Group: AvatarGroup });

export default Avatar;
export { Avatar, AvatarGroup };
export type { AvatarProps, AvatarStatus } from "./Avatar";
export type { AvatarGroupProps } from "./AvatarGroup";
export type { AvatarSize, AvatarShape } from "./groupContext";
