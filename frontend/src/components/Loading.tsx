import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";

import ListRow from "./beyond/primitives/listRow";
import Skeleton from "./beyond/primitives/skeleton";
import Pane from "./Pane";
import "./loading.css";

type Props = {
  /** What a screen reader hears, such as "Loading players". */
  label: string;
  /** For the element around the shapes, such as "board". */
  className?: string;
  children: ReactNode;
};

/** When the last one came and left. */
let last = { from: 0, to: 0 };

/** Holds the place of what comes. Its shapes are the ones below, inside the same classes as the real thing. They take their space at once and show only after 150 ms. One that follows another goes on with it, so nothing blinks. */
export default function Loading({ label, className, children }: Props) {
  const said = useRef<HTMLSpanElement>(null);
  const shapes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const now = performance.now();
    const from = last.to > 0 && now - last.to < 50 ? last.from : now;
    for (const { current } of [said, shapes]) if (current) current.style.animationDelay = `${from - now}ms`;
    return () => {
      last = { from, to: performance.now() };
    };
  }, []);

  return (
    <>
      <span ref={said} role="status" aria-label={label} className="sr-only loadingLook" />
      <div ref={shapes} aria-hidden inert className={className ? `loadingLook ${className}` : "loadingLook"}>
        {children}
      </div>
    </>
  );
}

/** Rows of a list. The class and the lines are those of the rows that come. face: the size of a player's face or of a server's tile. */
export function LoadingRows({ count = 4, lines = 2, face = "player", className = "playerRow", group }: { count?: number; lines?: 1 | 2 | 3; face?: "player" | "server" | "none"; className?: string; group?: string }) {
  return (
    <ListRow.Group className={group}>
      {Array.from({ length: count }, (_, i) => (
        <ListRow
          key={i}
          className={`${className} loadingRow`}
          leading={face !== "none" && <Skeleton className="loadingFace" data-face={face} />}
          title={<Skeleton shape="text" />}
          description={lines > 1 && <Skeleton shape="text" lines={lines - 1} />}
        />
      ))}
    </ListRow.Group>
  );
}

/** Rows inside a pane, with the space around them that a list has there. */
export const LoadingList = (rows: ComponentProps<typeof LoadingRows>) => (
  <div className="pane__scroll">
    <LoadingRows {...rows} />
  </div>
);

/** A pane whose title is known, with rows or shapes of its own. */
export function LoadingPane({ title, note = true, className, fill, children = <LoadingList /> }: { title: string; note?: boolean; className?: string; fill?: boolean; children?: ReactNode }) {
  return (
    <Pane title={title} note={note ? <Skeleton shape="text" className="loadingNote" /> : undefined} className={className} fill={fill}>
      {children}
    </Pane>
  );
}

/** Settings rows: a name and its control. titled: a heading that shows is above them. */
export function LoadingFields({ count = 5, titled = true }: { count?: number; titled?: boolean }) {
  return (
    <section className="settings">
      <h2 className={titled ? undefined : "sr-only"}>
        <Skeleton shape="text" className="loadingName" />
      </h2>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="settings__row">
          <Skeleton shape="text" className="loadingName" />
          <Skeleton className="loadingControl" />
        </div>
      ))}
    </section>
  );
}

/** A form with the fields under each other and one button. */
export function LoadingForm({ count = 2, button = true }: { count?: number; button?: boolean }) {
  return (
    <div className="stack">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="loadingField">
          <Skeleton shape="text" className="loadingName" />
          <Skeleton className="loadingControl" />
        </div>
      ))}
      {button && <Skeleton className="loadingControl" />}
    </div>
  );
}
