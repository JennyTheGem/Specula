import { useLayoutEffect, type RefObject } from "react";

/** When this leaves the page with the focus on it, `to` says who gets the focus. `to` keeps its identity. */
export function useHandOn(ref: RefObject<HTMLElement | null>, to: (gone: HTMLElement) => HTMLElement | null | undefined) {
  useLayoutEffect(() => {
    const own = ref.current;
    return () => {
      if (own && own === document.activeElement) to(own)?.focus({ preventScroll: true });
    };
  }, [ref, to]);
}
