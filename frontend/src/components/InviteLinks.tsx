import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, ApiError, isSample, type JoinLink, type JoinNote, type LinkPlan, type MadeInvite, type Server } from "../api";
import { JOIN_NOTES } from "../api/joinPage";
import { spanText } from "../banTime";
import { LINK_TIMES, linkName, MAX_LINK_NAME, MAX_LINKS, MAX_USES, USUAL_LINK } from "../joinLinks";
import { useRunning } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { link as linkIcon } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Checkbox from "./beyond/primitives/checkbox";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import ListRow from "./beyond/primitives/listRow";
import NumberInput from "./beyond/primitives/numberInput";
import Select from "./beyond/primitives/select";
import { onlyOnce } from "./playerActions";
import TimeLeft from "./TimeLeft";
import "./inviteLinks.css";

/** any is the box for no limit. It and uses stay while the link has no end, uses also while the box is ticked, and note while it is a direct one. */
type Draft = Omit<LinkPlan, "uses"> & { uses: number; any: boolean };
const START: Draft = { ...USUAL_LINK, any: false };
/** Someone else was faster: 20 are open, or links are off. */
const hopeless = (error: unknown) => error instanceof ApiError && (error.code === "full" || error.code === "linksOff");

function LinkRow({ serverId, link: { id, name, by, until, uses, used, direct, note } }: { serverId: string; link: JoinLink }) {
  const { t } = useTranslation();
  const about = useId();
  const key = `${serverId}/link/${id}`;
  const running = useRunning()(key) !== undefined;
  const kind = t(direct ? "links.rowDirect" : note === "required" ? "links.rowNote" : "links.rowAsks");
  const title = name || kind;
  const end = (): Promise<boolean> => run(key, "end", () => api.endLink(serverId, id), { done: name ? t("links.endedName", { name: `\u2068${name}\u2069` }) : t("links.ended"), failed: t("links.endFailed"), again: () => end(), hopeless });

  return (
    <ListRow
      // Text in another direction must not turn the row around.
      title={<bdi>{title}</bdi>}
      description={
        <span id={about}>
          {name && `${kind}. `}
          {until === null ? t("links.noEnd") : <TimeLeft until={until} />}, {uses === null ? t("links.used", { count: used }) : t("links.left", { count: uses, left: uses - used })}, {t("player.by", { name: by })}
        </span>
      }
      showActions="always"
      actionsLabel={title}
      actions={
        // Many rows have the same name, the text beside it tells them apart.
        <Button size="sm" tone="secondary" aria-label={t("links.endName", { name: title })} aria-describedby={about} status={running ? "loading" : "idle"} onClick={() => void end()}>
          {t("links.end")}
        </Button>
      }
    />
  );
}

/** arrive: they took the place of a new link's address, so the focus goes here. */
function OpenLinks({ serverId, links, arrive }: { serverId: string; links: JoinLink[]; arrive: boolean }) {
  const { t } = useTranslation();
  const label = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // A row can leave with the focus on it: ended here or elsewhere, used up or over.
  const before = useRef(links);
  useEffect(() => {
    if (arrive) heading.current?.focus();
  }, [arrive]);
  useLayoutEffect(() => {
    const left = before.current.some(({ id }) => !links.some((link) => link.id === id));
    before.current = links;
    if (left && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [links]);
  return (
    <section className="linkPart" aria-labelledby={label}>
      <h3 ref={heading} id={label} tabIndex={-1}>
        {/* The number, because on a phone the list can end right between two rows. */}
        {t("links.open")} {links.length > 0 && <span className="linkCount">{links.length}</span>}
      </h3>
      {links.length ? (
        <ListRow.Group className="linkList" aria-labelledby={label} onClickCapture={onlyOnce}>
          {links.map((link) => (
            <LinkRow key={link.id} serverId={serverId} link={link} />
          ))}
        </ListRow.Group>
      ) : (
        <p className="meta">{t("links.none")}</p>
      )}
    </section>
  );
}

/** Safari leaves the focus in the number, which counts only once it is left. */
const takeFocus = ({ currentTarget }: MouseEvent<HTMLElement>) => flushSync(() => currentTarget.focus());

type FormProps = { plan: Draft; change: (patch: Partial<Draft>) => void; full: boolean; busy: boolean; first: RefObject<HTMLButtonElement | null>; make: () => void; close: () => void };

function NewLink({ plan, change, full, busy, first, make, close }: FormProps) {
  const { t, i18n } = useTranslation();
  const words = plan.lasts === null ? (plan.direct ? "links.noLimitDirect" : "links.noLimit") : plan.any && (plan.direct ? "links.anyHintDirect" : "links.anyHint");

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!busy && !full) make();
  };

  return (
    <form className="stack linkPart" onSubmit={submit} noValidate>
      <h3>{t("links.new")}</h3>
      <Field label={t("links.name")} hint={t("links.nameHint")}>
        <Input value={plan.name} maxLength={MAX_LINK_NAME} autoComplete="off" onChange={(event) => change({ name: event.target.value })} />
      </Field>
      {/* The backend has only links that ask. */}
      {isSample && (
        <Field label={t("links.kind")} hint={t(plan.direct ? "links.directHint" : "links.asksHint")}>
          <Button.Group type="switcher" tone="field" value={plan.direct ? "direct" : "asks"} onValueChange={(value) => change({ direct: value === "direct" })}>
            <Button value="asks">{t("links.asks")}</Button>
            <Button value="direct">{t("links.direct")}</Button>
          </Button.Group>
        </Field>
      )}
      {!plan.direct && (
        <Field label={t("links.note")} layout="inline">
          <Select value={plan.note} options={JOIN_NOTES.map((value) => ({ value, label: t(`joinPage.notes.${value}`) }))} onValueChange={(note) => change({ note: note as JoinNote })} />
        </Field>
      )}
      <Field label={t("bans.how")}>
        <Button.Group type="switcher" tone="field" className="linkTimes" value={String(plan.lasts)} onValueChange={(value) => change({ lasts: value === "null" ? null : Number(value) })}>
          {LINK_TIMES.map((time) => (
            <Button key={String(time)} value={String(time)} onClickCapture={takeFocus}>
              {time === null ? t("bans.forever") : spanText(time, i18n.resolvedLanguage)}
            </Button>
          ))}
        </Button.Group>
      </Field>
      <div role="group" aria-label={t("links.uses")} className={plan.direct ? "linkUses linkUses--direct" : "linkUses"}>
        {/* Beside the field, inside it both would get the same id. */}
        {plan.lasts !== null && (
          <Checkbox checked={plan.any} onClickCapture={takeFocus} onCheckedChange={(any) => change({ any })}>
            {t("links.any")}
          </Checkbox>
        )}
        <Field label={t("links.uses")}>
          {!words && (
            <NumberInput
              min={1}
              max={MAX_USES}
              value={plan.uses}
              decrementLabel={t("game.less", { label: t("links.uses") })}
              incrementLabel={t("game.more", { label: t("links.uses") })}
              onValueChange={(uses) => uses !== null && change({ uses })}
            />
          )}
        </Field>
        <p role="status">{words && t(words)}</p>
      </div>
      {full && <p>{t("links.full", { count: MAX_LINKS })}</p>}
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClickCapture={onlyOnce} onClick={close}>
          {t("links.close")}
        </Button>
        <Button
          ref={first}
          type="submit"
          tone="primary"
          status={busy ? "loading" : "idle"}
          disabled={full && !busy}
          focusableWhenDisabled
          // A held Enter that opened the dialog must not make a link too.
          onKeyDown={(event) => event.key === "Enter" && event.repeat && event.preventDefault()}
          onClickCapture={onlyOnce}
          onClick={takeFocus}
        >
          {t("links.make")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

function Address({ made: { id, address }, links, done }: { made: MadeInvite; links: JoinLink[]; done: () => void }) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const there = links.some((link) => link.id === id);
  // The live data can bring it a moment later.
  const [seen, setSeen] = useState(there);
  if (there && !seen) setSeen(true);
  useEffect(() => field.current?.focus(), []);
  return (
    <div className="stack">
      <Field label={t("links.address")} hint={t(seen && !there ? "links.over" : "links.once")}>
        <Input ref={field} readOnly value={address} onFocus={(event) => event.currentTarget.select()} />
      </Field>
      <Dialog.Actions>
        <Button tone="secondary" onClick={done}>
          {t("links.done")}
        </Button>
        <Button copy={address} tone="primary" successLabel={t("menu.copied")} errorLabel={t("menu.copyFailed")}>
          {t("links.copy")}
        </Button>
      </Dialog.Actions>
    </div>
  );
}

/** The button and its dialog, for those with the right for players and while links are on. */
export default function InviteLinks({ server, links }: { server: Server; links: JoinLink[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Only here: the address is shown once and kept nowhere.
  const [made, setMade] = useState<MadeInvite | null>(null);
  const [arrive, setArrive] = useState(false);
  const [plan, setPlan] = useState<Draft>(START);
  const first = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const key = `${server.id}/link`;
  const busy = useRunning()(key) !== undefined;

  const show = (start: Draft = { ...START, note: server.joinNote ?? USUAL_LINK.note }) => {
    setPlan(start);
    setMade(null);
    setArrive(false);
    setOpen(true);
  };
  const close = () => setOpen(false);
  const toList = () => {
    show();
    setArrive(true);
  };
  const make = async (plan: Draft) => {
    const { any, uses, name, lasts, direct, note } = plan;
    // Try again can be pressed after the dialog or the page was left.
    if (!here.current) return;
    show(plan);
    await run(key, "make", async () => setMade(await api.makeLink(server.id, { name: linkName(name), lasts, uses: any || lasts === null ? null : uses, direct, note: direct ? "off" : note })), { failed: t("links.makeFailed"), again: () => make(plan), hopeless });
  };

  return (
    <>
      <Button ref={opener} shape="square" size="sm" tone="ghost" className="linksOpen" icon={<DrawnIcon icon={linkIcon} />} label={links.length ? t("links.titleCount", { count: links.length }) : t("links.title")} onClick={() => show()} />
      {/* Links can be switched off while it is open: the title gets the focus, the search beside the button would unfold.
          With an address in it only its own button closes it. A double click on the icon opens it, no more. */}
      <Dialog open={open} onClose={close} onBackdropClick={onlyOnce} dismissible={!busy && !made} title={t(made ? "links.madeTitle" : "links.title")} initialFocus={first} restoreFocus={() => opener.current ?? document.querySelector<HTMLElement>("h1")}>
        {made ? (
          <Address made={made} links={links} done={toList} />
        ) : (
          <>
            <OpenLinks serverId={server.id} links={links} arrive={arrive} />
            <NewLink plan={plan} change={(patch) => setPlan((now) => ({ ...now, ...patch }))} full={links.length >= MAX_LINKS} busy={busy} first={first} make={() => void make(plan)} close={close} />
          </>
        )}
      </Dialog>
    </>
  );
}
