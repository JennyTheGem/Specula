import BadgeBase from "./Badge";
import BadgeAnchor from "./BadgeAnchor";

const Badge = Object.assign(BadgeBase, { Anchor: BadgeAnchor });

export default Badge;
export { Badge, BadgeAnchor };
export type { BadgeProps } from "./Badge";
export type { BadgeAnchorProps } from "./BadgeAnchor";
