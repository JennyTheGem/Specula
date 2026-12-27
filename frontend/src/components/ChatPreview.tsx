import { clockText, LAST, type Announce, type ChatLine } from "../countdown";

/** The lines as the game's chat shows them. The last numbers share one. */
export default function ChatPreview({ lines, language }: { lines: ChatLine[]; language: Announce["language"] }) {
  const numbers = lines.filter(({ left, text }) => left <= LAST && text === String(left));
  const rows = [...lines.filter((l) => !numbers.includes(l)), ...(numbers.length ? [{ left: numbers[0].left, text: numbers.map((l) => l.text).join(", ") }] : [])];
  return (
    <ol className="chatPreview" lang={language}>
      {rows.map(({ left, text }, i) => (
        <li key={i}>
          <span className="meta">{clockText(left)}</span>
          <span>{`[Server] ${text}`}</span>
        </li>
      ))}
    </ol>
  );
}
