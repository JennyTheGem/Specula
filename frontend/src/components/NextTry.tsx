/** The time of useWait. It is not read out every second. */
export default function NextTry({ left }: { left?: string }) {
  return left === undefined ? null : (
    <p className="meta" role="timer">
      {left}
    </p>
  );
}
