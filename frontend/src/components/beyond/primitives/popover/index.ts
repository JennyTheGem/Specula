import PopoverBase, { PopoverTrigger, PopoverContent, PopoverClose } from "./Popover";

const Popover = Object.assign(PopoverBase, { Trigger: PopoverTrigger, Content: PopoverContent, Close: PopoverClose });

export default Popover;
export { Popover, PopoverTrigger, PopoverContent, PopoverClose };
export type { PopoverProps, PopoverTriggerProps, PopoverContentProps, PopoverCloseProps } from "./Popover";
