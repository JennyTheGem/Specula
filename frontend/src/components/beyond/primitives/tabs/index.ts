import TabsBase, { TabsList, TabsTab, TabsPanel, TabsTrack } from "./Tabs";

const Tabs = Object.assign(TabsBase, { List: TabsList, Tab: TabsTab, Panel: TabsPanel, Track: TabsTrack });

export default Tabs;
export { Tabs, TabsList, TabsTab, TabsPanel, TabsTrack };
export type { TabsProps, TabsListProps, TabsTabProps, TabsPanelProps, TabsTrackProps } from "./Tabs";
