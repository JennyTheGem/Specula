import { useLook } from "../look";
import GrainGradient from "./beyond/backgrounds/grainGradient";

const COLORS = [1, 2, 3, 4].map((n) => `var(--light-${n})`);

/** The slow light behind the glass. It comes from below, where the pages have the least text. */
export default function Backdrop() {
  const light = useLook((s) => s.light);
  if (!light) return null;
  return (
    <div className="backdrop" aria-hidden="true">
      <GrainGradient edge="bottom" reach={0.95} scale={1.5} colors={COLORS} grain={0.6} speed={0.8} fps={30} interactive={false} />
    </div>
  );
}
