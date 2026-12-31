import { useEffect, useRef, type ReactNode } from "react";

type Props = { icon: ReactNode; title: string; end?: string; children: ReactNode };

/** What takes the place of a form or a page that is over. The focus starts on its title. */
export default function Outcome({ icon, title, end, children }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="outcome" data-end={end}>
      <span className="outcome__icon">{icon}</span>
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </div>
  );
}
