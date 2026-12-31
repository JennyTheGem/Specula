"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { createUploadQueue, type UploadFn, type UploadOptions } from "./uploads";

/**
 * Uploads files a few at a time through `upload(file, { signal, onProgress })`. Cancel aborts the signal,
 * retry starts over, and a late result from an attempt that was cancelled or retried is dropped.
 */
export function useUploads(upload: UploadFn, { concurrency = 3, autoStart = true }: UploadOptions = {}) {
    const [queue] = useState(() => createUploadQueue(upload, { concurrency, autoStart }));
    useLayoutEffect(() => queue.setUpload(upload), [queue, upload]);
    const items = useSyncExternalStore(queue.subscribe, queue.getItems, queue.getItems);

    useEffect(() => queue.setConcurrency(concurrency), [queue, concurrency]);

    // Aborts on unmount. Checked a microtask later, so a StrictMode remount keeps its uploads.
    const live = useRef(false);
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
            queueMicrotask(() => {
                if (!live.current) queue.abortAll();
            });
        };
    }, [queue]);

    return { items, add: queue.add, start: queue.start, cancel: queue.cancel, retry: queue.retry, remove: queue.remove, clear: queue.clear };
}
