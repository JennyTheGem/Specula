import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, type JoinLink, type LinkPlan, type Server } from "../api";
import { spanText } from "../banTime";
import { LINK_TIMES, MAX_LINKS, MAX_USES, USUAL_LINK } from "../joinLinks";
import { useRunning } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { link as linkIcon } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import ListRow from "./beyond/primitives/listRow";
import NumberInput from "./beyond/primitives/numberInput";
import { onlyOnce } from "./playerActions";
import TimeLeft from "./TimeLeft";
import "./bans.css";
import "./inviteLinks.css";

type Made = { id: string; address: string };

function LinkRow({ serverId, link: { id, by, until, uses, used, direct } }: { serverId: string; link: JoinLink }) {
  const { t } = useTranslation();
  const about = useId();
  const key = `${serverId}/link/${id}`;
  const running = useRunning()(key) !== undefined;
  const title = t(direct ? "links.rowDirect" : "links.rowAsks");
  const end = (): Promise<boolean> => run(key, "end", () => api.endLink(serverId, id), { done: t("links.ended"), failed: t("links.endFailed"), again: () => end() });

  return (
    <ListRow
      title={title}
      description={
        <span id={about}>
          <TimeLeft until={until} />, {t("links.left", { count: uses, left: uses - used })}, {t("player.by", { name: by })}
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

function OpenLinks({ serverId, links }: { serverId: string; links: JoinLink[] }) {
  const { t } = useTranslation();
  const label = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // A row can leave with the focus on it: ended here or elsewhere, used up or over.
  const before = useRef(links);
  useLayoutEffect(() => {
    const left = before.current.some(({ id }) => !links.some((link) => link.id === id));
    before.current = links;
    if (left && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [links]);
  return (
    <section className="linkPart" aria-labelledby={label}>
      <h3 ref={heading} id={label} tabIndex={-1}>
        {t("links.open")}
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

type FormProps = { full: boolean; busy: boolean; first: RefObject<HTMLButtonElement | null>; make: (plan: LinkPlan) => void; close: () => void };

function NewLink({ full, busy, first, make, close }: FormProps) {
  const { t, i18n } = useTranslation();
  const [plan, setPlan] = useState(USUAL_LINK);
  const change = (patch: Partial<LinkPlan>) => setPlan((now) => ({ ...now, ...patch }));

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!busy && !full) make(plan);
  };

  return (
    <form className="stack linkPart" onSubmit={submit} noValidate>
      <h3>{t("links.new")}</h3>
      <Field label={t("links.kind")} hint={t(plan.direct ? "links.directHint" : "links.asksHint")}>
        <Button.Group type="switcher" tone="field" value={plan.direct ? "direct" : "asks"} onValueChange={(value) => change({ direct: value === "direct" })}>
          <Button value="asks">{t("links.asks")}</Button>
          <Button value="direct">{t("links.direct")}</Button>
        </Button.Group>
      </Field>
      <Field label={t("bans.how")}>
        <Button.Group type="switcher" tone="field" className="banTimes" value={String(plan.lasts)} onValueChange={(value) => change({ lasts: Number(value) })}>
          {LINK_TIMES.map((time) => (
            <Button key={time} value={String(time)}>
              {spanText(time, i18n.resolvedLanguage)}
            </Button>
          ))}
        </Button.Group>
      </Field>
      <Field label={t("links.uses")}>
        <NumberInput
          min={1}
          max={MAX_USES}
          value={plan.uses}
          decrementLabel={t("game.less", { label: t("links.uses") })}
          incrementLabel={t("game.more", { label: t("links.uses") })}
          onValueChange={(uses) => uses !== null && change({ uses })}
        />
      </Field>
      {full && <p>{t("links.full", { count: MAX_LINKS })}</p>}
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClick={close}>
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
          // Safari leaves the focus in the number, which counts only once it is left.
          onClick={({ currentTarget }) => flushSync(() => currentTarget.focus())}
        >
          {t("links.make")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

function Address({ made: { id, address }, links, close }: { made: Made; links: JoinLink[]; close: () => void }) {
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
        <Button tone="secondary" onClick={close}>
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
  const [made, setMade] = useState<Made | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const key = `${server.id}/link`;
  const busy = useRunning()(key) !== undefined;

  const show = () => {
    setMade(null);
    setOpen(true);
  };
  const close = () => setOpen(false);
  const make = async (plan: LinkPlan) => {
    // Try again can be pressed after the dialog or the page was left.
    if (!here.current) return;
    show();
    await run(key, "make", async () => setMade(await api.makeLink(server.id, plan)), { failed: t("links.makeFailed"), again: () => make(plan) });
  };

  return (
    <>
      <Button ref={opener} shape="square" size="sm" tone="ghost" className="linksOpen" icon={<DrawnIcon icon={linkIcon} />} label={t("links.title")} onClick={show} />
      {/* Links can be switched off while it is open: the title gets the focus, the search beside the button would unfold.
          With an address in it only its own button closes it. A double click on the icon opens it, no more. */}
      <Dialog open={open} onClose={close} onBackdropClick={onlyOnce} dismissible={!busy && !made} title={t(made ? "links.madeTitle" : "links.title")} initialFocus={first} restoreFocus={() => opener.current ?? document.querySelector<HTMLElement>("h1")}>
        {made ? (
          <Address made={made} links={links} close={close} />
        ) : (
          <>
            <OpenLinks serverId={server.id} links={links} />
            <NewLink full={links.length >= MAX_LINKS} busy={busy} first={first} make={(plan) => void make(plan)} close={close} />
          </>
        )}
      </Dialog>
    </>
  );
}
