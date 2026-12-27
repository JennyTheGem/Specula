import AccordionBase, { AccordionItem } from "./Accordion";

const Accordion = Object.assign(AccordionBase, { Item: AccordionItem });

export default Accordion;
export { Accordion, AccordionItem };
export type { AccordionProps, AccordionItemProps } from "./Accordion";
