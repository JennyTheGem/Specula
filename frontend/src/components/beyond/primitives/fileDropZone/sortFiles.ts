import { accepts } from "../fileButton/accepts";

export type FileRejection = { file: File; reason: "type" | "size" | "count" };

/** 1000 based, as file managers show it: "5 MB". */
export const formatSize = (bytes: number) =>
    bytes >= 1e9 ? `${+(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${+(bytes / 1e6).toFixed(1)} MB` : bytes >= 1e3 ? `${Math.round(bytes / 1e3)} KB` : `${bytes} bytes`;

/** Splits files into the ones the zone takes and the ones it does not. `held` counts files already there toward `maxFiles`. */
export function sortFiles(
    files: File[],
    { accept, multiple, maxSize, maxFiles, held = 0 }: { accept?: string; multiple?: boolean; maxSize?: number; maxFiles?: number; held?: number },
) {
    const accepted: File[] = [];
    const rejected: FileRejection[] = [];
    const room = multiple ? (maxFiles ?? Infinity) - held : 1;
    for (const file of files) {
        if (!accepts(file, accept)) rejected.push({ file, reason: "type" });
        else if (maxSize !== undefined && file.size > maxSize) rejected.push({ file, reason: "size" });
        else if (accepted.length >= room) rejected.push({ file, reason: "count" });
        else accepted.push(file);
    }
    return { accepted, rejected };
}
