import type { NewServer, SetupInfo } from "./api";

export const firstValues = (host: SetupInfo, name = ""): NewServer => ({ name, type: host.types[0], version: host.versions[0], memory: Math.min(4, host.hostMemory) });
