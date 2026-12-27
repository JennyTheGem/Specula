import StickyBarBase, { StickyTitle } from "./StickyBar";

const StickyBar = Object.assign(StickyBarBase, { Title: StickyTitle });

export default StickyBar;
export { StickyBar, StickyTitle };
export type { StickyBarProps, StickyTitleProps } from "./StickyBar";
export { scrollParent, useScrolledPast } from "./useScrolledPast";
