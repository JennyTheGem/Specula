import ListRowBase, { ListRowGroup } from "./ListRow";

// ListRow.Group reads as what it is at the call site, and keeps the pair to one import.
const ListRow = Object.assign(ListRowBase, { Group: ListRowGroup });

export default ListRow;
export { ListRow, ListRowGroup };
export type { ListRowProps, ListRowGroupProps } from "./ListRow";
