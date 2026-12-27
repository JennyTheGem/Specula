import { useId, type ReactNode } from "react";

import ScrollArea from "./beyond/primitives/scrollArea";

type Props = {
  title: string;
  /** The quiet line under the title: a count or a state. */
  note?: ReactNode;
  action?: ReactNode;
  /** Stands above the list, such as a search. */
  tools?: ReactNode;
  /** Scrolls inside the pane. */
  list?: ReactNode;
  /** Stands under the list, such as a form. */
  foot?: ReactNode;
  children?: ReactNode;
  as?: "h1" | "h2";
  fill?: boolean;
  className?: string;
};

/** One part of the board: a head, then its content. */
export default function Pane({ title, note, action, tools, list, foot, children, as: Heading = "h2", fill = true, className }: Props) {
  const id = useId();
  return (
    <section className={["pane", fill && "pane--fill", className].filter(Boolean).join(" ")} aria-labelledby={id}>
      <header className="pane__head">
        <div className="pane__title">
          <Heading id={id} tabIndex={-1}>
            {title}
          </Heading>
          {note !== undefined && <p className="meta">{note}</p>}
        </div>
        {action}
      </header>
      {tools && <div className="pane__tools">{tools}</div>}
      {list && (
        <ScrollArea className="pane__scroll" aria-labelledby={id}>
          {list}
        </ScrollArea>
      )}
      {children}
      {foot && <div className="pane__foot">{foot}</div>}
    </section>
  );
}
