import { useLayoutEffect, useRef } from "react";

import { holdFocus } from "../actions";

/** In a row that live data can take away at any moment, also while its menu is open: the focus it takes along goes to the title. */
export default function KeepFocus() {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = root.current!;
    return () => {
      if (document.activeElement !== document.body) requestAnimationFrame(holdFocus(node));
    };
  }, []);
  return <span ref={root} hidden />;
}
