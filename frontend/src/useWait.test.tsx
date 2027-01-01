import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import i18n from "./i18n";
import { useWait } from "./useWait";

afterEach(() => vi.restoreAllMocks());

test("a wait of 4 seconds starts at 0:04, whatever the clock says", async () => {
  await i18n.changeLanguage("en");
  const field = { current: null };
  for (const at of [1000.1, 1234.567, 4095.9, 4097.3, 5000.3, 8191.9, 70000.7]) {
    vi.spyOn(performance, "now").mockReturnValue(at);
    const { result, unmount } = renderHook(() => useWait(field));
    act(() => result.current.start(4000));
    expect(result.current.left, String(at)).toBe("Next try in 0:04");
    unmount();
  }
});
