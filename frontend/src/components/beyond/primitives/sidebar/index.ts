import SidebarBase, { SidebarGroup, SidebarItem } from "./Sidebar";

const Sidebar = Object.assign(SidebarBase, { Group: SidebarGroup, Item: SidebarItem });

export default Sidebar;
export { Sidebar, SidebarGroup, SidebarItem };
export type { SidebarProps, SidebarGroupProps, SidebarItemProps } from "./Sidebar";
export { SIDEBAR_LABELS, type SidebarLabels } from "./labels";
