import { Transform } from "node:stream";

const HEAD = 8;
/** In bytes. Docker cuts a log at 16 KB, so a longer frame is a lie. */
const LONGEST = 1024 * 1024;

/** Takes Docker's frames apart: one byte for stdout or stderr, three zeros, four with the length, then that much of the log. Nothing is kept but a head that is not whole yet. */
export function unframe() {
  const head = Buffer.alloc(HEAD);
  let filled = 0;
  let left = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const parts: Buffer[] = [];
      for (let at = 0; at < chunk.length; ) {
        if (left) {
          const part = chunk.subarray(at, at + left);
          parts.push(part);
          at += part.length;
          left -= part.length;
          continue;
        }
        const copied = chunk.copy(head, filled, at, at + HEAD - filled);
        at += copied;
        filled += copied;
        if (filled < HEAD) break;
        filled = 0;
        left = head.readUInt32BE(4);
        // 3 would be an error of Docker, in its own words.
        if (head[0] > 2 || head[1] || head[2] || head[3] || left > LONGEST) return done(new Error("no log"));
      }
      if (parts.length) this.push(Buffer.concat(parts));
      done();
    },
  });
}
