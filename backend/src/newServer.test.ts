import { totalmem } from "node:os";
import { expect, test, vi } from "vitest";
import { LEAST_MEMORY } from "../../shared/newServer.ts";
import { hostMemory } from "./newServer.ts";

vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), totalmem: vi.fn() }));

test("the memory of the machine is whole GB, and a small one still gets a server", () => {
  const GB = 2 ** 30;
  for (const [bytes, gb] of [[0.9 * GB, LEAST_MEMORY], [1.9 * GB, LEAST_MEMORY], [3.9 * GB, 3], [64 * GB, 64]]) {
    vi.mocked(totalmem).mockReturnValue(bytes);
    expect(hostMemory()).toBe(gb);
  }
});
