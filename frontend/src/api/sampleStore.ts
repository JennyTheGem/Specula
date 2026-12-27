/** One value that survives a reload. With storage blocked it lasts until one. */
export function stored(key: string) {
  let kept: string | null = null;
  return {
    get() {
      try {
        return localStorage.getItem(key);
      } catch {
        return kept;
      }
    },
    set(value: string | null) {
      kept = value;
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        // Storage is blocked.
      }
    },
  };
}
