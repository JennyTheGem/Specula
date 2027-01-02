import { LEAST_MEMORY } from "../../shared/newServer.ts";
import type { NewServer, SetupInfo } from "./api";

export const firstValues = (host: SetupInfo, name = ""): NewServer => ({ name, type: host.types[0], version: host.versions[host.types[0]][0], memory: Math.max(LEAST_MEMORY, Math.min(4, host.serverMemory)) });
