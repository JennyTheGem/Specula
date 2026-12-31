import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, NotBuiltError, type PageLook, type PublicPageName } from "../../api";
import { MEDIA_ACCEPT, MEDIA_MB } from "../../api/pageLook";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { image, imageAdd, trash, video } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import FileDropZone from "../beyond/primitives/fileDropZone";
import RadioGroup from "../beyond/primitives/radioGroup";
import TruncateMiddle from "../beyond/text/truncateMiddle";
import "./publicPages.css";

function FormPicture({ form }: { form: PageLook["form"] }) {
  return (
    <svg className="formPicture" viewBox="0 0 96 60" aria-hidden="true">
      <g transform={form === "center" ? "translate(32)" : undefined}>
        <rect className="formPicture__panel" width="32" {...(form === "center" ? { y: 7, height: 50, rx: 3 } : { height: 60 })} />
        <rect x="6" y="14" width="14" height="4" />
        <rect x="6" y="24" width="20" height="6" />
        <rect x="6" y="34" width="20" height="6" />
        <rect className="formPicture__button" x="6" y="45" width="20" height="6" />
      </g>
    </svg>
  );
}

type Props = {
  serverId: string;
  page: PublicPageName;
  value: PageLook;
  /** What the choice of the position is called. Without it there is none. */
  formLabel?: string;
  onChange: (value: PageLook) => void;
};

/** The background of a public page, and where its form stands. */
export default function LookFields({ serverId, page, value, formLabel, onChange }: Props) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState<"joinPage.uploadFailed" | "load.notBuilt" | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const zone = useRef<HTMLLabelElement>(null);
  const { background, form } = value;

  // An upload takes a while: it goes into the page as it is by then, or nowhere once this one is closed.
  const latest = useRef<Pick<Props, "value" | "onChange"> | null>(null);
  useLayoutEffect(() => {
    latest.current = { value, onChange };
  });
  useEffect(() => () => void (latest.current = null), []);
  const change = (patch: Partial<PageLook>) => latest.current?.onChange({ ...latest.current.value, ...patch });

  const upload = async ([file]: File[]) => {
    if (!file) return;
    setFailed(null);
    try {
      change({ background: await api.uploadBackground(serverId, page, file) });
    } catch (error) {
      setFailed(error instanceof NotBuiltError ? "load.notBuilt" : "joinPage.uploadFailed");
      throw error;
    }
  };
  const remove = () => {
    zone.current?.querySelector("button")?.focus();
    setFailed(null);
    change({ background: null });
  };

  // Loaded out of sight, to find out whether the browser can show it.
  const trial = background && { src: background.url, hidden: true, onError: () => setBroken(background.url) };
  return (
    <>
      <Field
        label={t("joinPage.background")}
        hint={t("joinPage.backgroundHint", { size: MEDIA_MB })}
        error={failed ? t(failed) : background && broken === background.url ? t("joinPage.broken") : undefined}
      >
        <FileDropZone
          ref={zone}
          accept={MEDIA_ACCEPT}
          maxSize={MEDIA_MB * 1_000_000}
          value={[]}
          icon={<DrawnIcon icon={imageAdd} />}
          dropLabel={t("joinPage.drop")}
          buttonLabel={t("joinPage.choose")}
          noneLabel=""
          successLabel={t("joinPage.uploaded")}
          errorLabel=""
          chosenLabel={() => ""}
          rejectedLabel={(rejected) => {
            const [{ file, reason }] = rejected;
            return reason === "count" ? t("joinPage.oneFile") : t(reason === "size" ? "joinPage.tooBig" : "joinPage.wrongType", { name: file.name, size: MEDIA_MB });
          }}
          onFiles={upload}
          onReject={() => setFailed(null)}
        />
      </Field>
      {background && (
        <div className="pageFile">
          <DrawnIcon icon={background.kind === "video" ? video : image} play="off" />
          <TruncateMiddle text={background.name} />
          <Button tone="ghost" shape="square" label={t("joinPage.removeFile", { name: background.name })} icon={<DrawnIcon icon={trash} />} onClick={remove} />
          {background.kind === "video" ? <video key={background.url} {...trial} muted preload="metadata" /> : <img key={background.url} {...trial} alt="" />}
        </div>
      )}
      {formLabel && (
        <Field label={formLabel}>
          <RadioGroup
            orientation="horizontal"
            value={form}
            onValueChange={(place) => change({ form: place as PageLook["form"] })}
            options={(["side", "center"] as const).map((place) => ({
              value: place,
              label: (
                <span className="pageChoice">
                  <FormPicture form={place} />
                  {t(`joinPage.${place}`)}
                </span>
              ),
            }))}
          />
        </Field>
      )}
    </>
  );
}
