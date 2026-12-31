export type UploadStatus = "queued" | "uploading" | "done" | "failed" | "cancelled";

export type UploadItem = {
    id: string;
    name: string;
    /** Bytes. */
    size: number;
    status: UploadStatus;
    /** 0 to 1. Undefined while uploading means the server sends no progress. */
    progress?: number;
    /** Why it failed, shown under the name. */
    error?: string;
    file?: File;
};

export type UploadContext = {
    /** Aborts when the upload is cancelled or removed. */
    signal: AbortSignal;
    /** A fraction from 0 to 1, or undefined when the length is unknown. */
    onProgress: (fraction: number | undefined) => void;
};

export type UploadFn = (file: File, context: UploadContext) => Promise<unknown>;

export type UploadOptions = {
    /** Uploads running at once. */
    concurrency?: number;
    /** Starts files as they are added. Off: they wait for start(). */
    autoStart?: boolean;
};

const ACTIVE = new Set<UploadStatus>(["queued", "uploading"]);
export const isActive = (item: UploadItem) => ACTIVE.has(item.status);

const reasonOf = (error: unknown) =>
    error instanceof Error ? error.message || undefined : typeof error === "string" && error ? error : undefined;

let seq = 0;

/** The upload queue without React: items, concurrency, abort and retry. Late results of a cancelled or retried attempt are dropped. */
export function createUploadQueue(upload: UploadFn, options: UploadOptions = {}) {
    let concurrency = options.concurrency ?? 3;
    let started = options.autoStart ?? true;
    let items: UploadItem[] = [];
    const runs = new Map<string, AbortController>();
    const listeners = new Set<() => void>();

    const emit = () => listeners.forEach((listener) => listener());
    const patch = (id: string, change: Partial<UploadItem>) => {
        items = items.map((item) => (item.id === id ? { ...item, ...change } : item));
    };
    const find = (id: string) => items.find((item) => item.id === id);

    const run = (item: UploadItem) => {
        const controller = new AbortController();
        runs.set(item.id, controller);
        patch(item.id, { status: "uploading", progress: 0, error: undefined });
        const current = () => runs.get(item.id) === controller;
        const settle = (change: Partial<UploadItem>) => {
            if (!current()) return;
            runs.delete(item.id);
            patch(item.id, change);
            pump();
        };
        const onProgress = (fraction: number | undefined) => {
            if (!current()) return;
            const was = find(item.id)?.progress;
            const next = fraction === undefined || !Number.isFinite(fraction) ? undefined : Math.min(1, Math.max(0, fraction, was ?? 0));
            if (next === was) return;
            patch(item.id, { progress: next });
            emit();
        };
        let promise: Promise<unknown>;
        try {
            promise = Promise.resolve(upload(item.file!, { signal: controller.signal, onProgress }));
        } catch (error) {
            promise = Promise.reject(error);
        }
        promise.then(
            () => settle({ status: "done", progress: 1 }),
            (error) => settle({ status: "failed", error: reasonOf(error) }),
        );
    };

    function pump() {
        if (started) {
            // NaN, 0 or a fraction still runs whole uploads, at least one.
            let free = Math.max(1, Math.floor(concurrency) || 1) - runs.size;
            for (const item of items) {
                if (free <= 0) break;
                if (item.status === "queued" && item.file) {
                    run(item);
                    free--;
                }
            }
        }
        emit();
    }

    const stop = (id: string) => {
        const controller = runs.get(id);
        runs.delete(id);
        controller?.abort();
    };

    return {
        getItems: () => items,
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
        /** Queues files and returns their ids. */
        add(files: Iterable<File>) {
            const added = Array.from(files, (file): UploadItem => ({ id: `upload-${++seq}`, name: file.name, size: file.size, status: "queued", progress: 0, file }));
            if (!added.length) return [];
            items = [...items, ...added];
            pump();
            return added.map((item) => item.id);
        },
        start() {
            started = true;
            pump();
        },
        /** Aborts a queued or running upload. */
        cancel(id: string) {
            const item = find(id);
            if (!item || !isActive(item)) return;
            stop(id);
            patch(id, { status: "cancelled" });
            pump();
        },
        /** Queues a failed or cancelled upload again, from 0. */
        retry(id: string) {
            const item = find(id);
            if (!item || isActive(item) || item.status === "done") return;
            patch(id, { status: "queued", progress: 0, error: undefined });
            pump();
        },
        remove(id: string) {
            if (!find(id)) return;
            stop(id);
            items = items.filter((item) => item.id !== id);
            pump();
        },
        /** Drops done and cancelled rows. Failed rows stay until retried or removed. */
        clear() {
            const kept = items.filter((item) => item.status !== "done" && item.status !== "cancelled");
            if (kept.length === items.length) return;
            items = kept;
            emit();
        },
        setConcurrency(next: number) {
            concurrency = next;
            pump();
        },
        /** Used by the next attempt to start. */
        setUpload(next: UploadFn) {
            upload = next;
        },
        /** Aborts everything in flight and queues it again from 0, so nothing is left looking busy. The next pump restarts it. */
        abortAll() {
            for (const id of [...runs.keys()]) {
                stop(id);
                patch(id, { status: "queued", progress: 0 });
            }
            emit();
        },
    };
}

export type UploadQueue = ReturnType<typeof createUploadQueue>;
