import { useEffect } from "react";

export function useTitle(...parts: (string | undefined)[]) {
  const title = [...parts, "Specula"].filter(Boolean).join(" - ");
  useEffect(() => {
    document.title = title;
  }, [title]);
}
