import DrawnIcon from "../beyond/icons/DrawnIcon";
import { warning } from "../beyond/icons/plain";

/** Marks a part with a mistake or with unsaved changes. The words for a screen reader stand beside it. */
export default function ChangeMark({ changed, wrong }: { changed: boolean; wrong: boolean }) {
  return wrong ? <DrawnIcon icon={warning} /> : changed && <span className="settingsTabs__changed" />;
}
