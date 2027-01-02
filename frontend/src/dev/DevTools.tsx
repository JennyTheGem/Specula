import { useId, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useMatch, useNavigate } from "react-router";

import { can } from "../access";
import { dev as tools, type Session } from "../api";
import { pickReal } from "../api/devSource";
import { hasOwnPassword, lookOf, type AnswerKind, type CodeStepKind, type InviteKind, type LinkKind, type Look, type PublicKind, type SetupKind } from "../api/sampleDev";
import { BOT_KINDS } from "../api/sampleDiscord";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { clock, close as closeIcon, eyeOff, flag, key, link, mapPin, robot, server as serverIcon, terminal, timeline, user, users } from "../components/beyond/icons/plain";
import { useMedia } from "../components/beyond/media/useBreakpoint";
import Button, { Switch } from "../components/beyond/primitives/button";
import Field from "../components/beyond/primitives/field";
import ScrollArea from "../components/beyond/primitives/scrollArea";
import Select from "../components/beyond/primitives/select";
import Sheet from "../components/beyond/primitives/sheet";
import Tabs from "../components/beyond/primitives/tabs";
import { playerPath } from "../playerName";
import { accountId, askForCode, passwordNeeded, readAgain, setSession, startSession, useStore } from "../store";
import { EVENTS, PUBLIC } from "./groups";
import { restage, showDev, useDev } from "./open";
import "./dev.css";

// This file only loads in development. Everything below but the switch needs the sample.
const dev = tools!;
/** Too narrow to see the page beside it. */
const NARROW = "(max-width: 47.99rem)";

const LOOKS: Look[] = ["owner", "coOwner", "admin", "serverAdmin", "moderator", "helper", "signedOut", "setup"];
const INVITES: InviteKind[] = ["fresh", "note", "soon", "expired", "used"];
const LINKS: LinkKind[] = ["asks", "note", "direct", "usedUp"];
const ANSWERS: AnswerKind[] = ["waiting", "accepted", "declined", "over"];
const SETUPS: SetupKind[] = ["code", "wait", "open"];
const CODE_STEPS: CodeStepKind[] = ["soonOver", "clockOff"];
const NOWHERE = "/servers/no-such-server";

const opener = () => document.querySelector<HTMLElement>("[data-dev-tools]") ?? document.querySelector("main");

const ICONS = { users, server: serverIcon, terminal, clock, timeline, mapPin, flag };

/** A few buttons about one thing. */
function Group({ icon, title, children }: { icon: ComponentProps<typeof DrawnIcon>["icon"]; title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="devGroup" role="group" aria-labelledby={id}>
      <h3 id={id}>
        <DrawnIcon icon={icon} play="off" />
        {title}
      </h3>
      <div className="devGroup__buttons">{children}</div>
    </div>
  );
}

const Press = (props: ComponentProps<typeof Button>) => <Button size="sm" tone="ghost" focusableWhenDisabled {...props} />;

/** What there is with the real backend too. */
function Panel({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const titleId = useId();
  const open = useDev((s) => s.open);
  const sheet = useMedia(NARROW);
  const content = (
    <>
      <div className="devTop">
        <Field label={t("dev.real")} layout="inline">
          <Switch checked={!tools} onCheckedChange={pickReal} />
        </Field>
      </div>
      {children}
    </>
  );

  return (
    <>
      <Sheet open={open && sheet} onClose={() => showDev(false)} restoreFocus={opener} side="right" title={t("dev.title")}>
        {content}
      </Sheet>
      {open && !sheet && (
        <aside className="devPanel" aria-labelledby={titleId}>
          <header className="devPanel__head">
            <h2 id={titleId}>{t("dev.title")}</h2>
            <Button
              shape="square"
              tone="ghost"
              icon={<DrawnIcon icon={closeIcon} />}
              label={t("dev.close")}
              onClick={() => {
                showDev(false);
                opener()?.focus();
              }}
            />
          </header>
          <ScrollArea className="devPanel__scroll" aria-labelledby={titleId}>
            {content}
          </ScrollArea>
        </aside>
      )}
    </>
  );
}

export default function DevTools() {
  return tools ? <SampleTools /> : <Panel />;
}

function SampleTools() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const opened = useMatch("/servers/:id/*")?.params.id;
  const sheet = useMedia(NARROW);
  const unencrypted = useDev((s) => s.unencrypted);
  const session = useStore((s) => s.session);
  const servers = useSyncExternalStore(dev.subscribe, dev.servers);
  const { fail, slow } = useSyncExternalStore(dev.subscribe, dev.answers);
  // Kept here, so it survives closing the panel.
  const [tab, setTab] = useState("events");
  // The open server, until another one is picked.
  const [picked, setPicked] = useState(opened);
  const [seen, setSeen] = useState(opened);
  if (opened !== seen) {
    setSeen(opened);
    if (servers.some((s) => s.id === opened)) setPicked(opened);
  }
  const server = servers.find((s) => s.id === picked) ?? servers.at(0);

  const go = (to: string) => {
    if (sheet) showDev(false);
    void navigate(to, { replace: to === pathname });
  };

  /** The open page, or the nearest one this session has. */
  const nearest = (now: Session) => {
    if (now.status !== "signedIn") return now.status === "setup" ? "/setup" : "/login";
    if (opened && dev.servers().some((s) => s.id === opened) && can(now.account, opened, "answer")) return pathname;
    return ["/settings", "/account", "/accounts", "/activity"].includes(pathname) ? pathname : "/servers";
  };

  const enter = (now: Session, to = nearest(now)) => {
    startSession(now);
    restage();
    go(to);
  };

  /** A page that needs someone who is signed in, and who may see its server. */
  const visit = (to: string, id?: string) => {
    const now = dev.session();
    if (now.status === "signedIn" && hasOwnPassword(now) && (!id || can(now.account, id, "answer"))) go(to);
    else enter(dev.lookAs("owner"), to);
  };

  const visitJoin = (token: string) => {
    restage();
    go(`/join/${token}`);
  };
  const visitInvite = (kind: InviteKind) => visitJoin(dev.invite(kind, server?.id ?? ""));

  const visitOwnLook = (form: "side" | "center") => {
    if (!server) return;
    dev.joinLook(server.id, form);
    visitInvite("fresh");
  };

  const visitPublic = (kind: PublicKind) => {
    go(dev.publicPage(kind, server?.id ?? ""));
    // Only a map looks different to who is signed in.
    if (!kind.startsWith("map")) return restage();
    // Only once the page is there: a new session on the old one would be sent elsewhere.
    setTimeout(() => {
      startSession(dev.lookAs(kind === "mapMember" ? "owner" : "signedOut"));
      restage();
    });
  };

  const on = session?.status === "signedIn";
  const live = session !== null && hasOwnPassword(session);
  /** The page for a new password has no live data that would tell it. */
  const tell = () => void (accountId() && readAgain());
  const look = lookOf(session ?? dev.session());

  return (
    <Panel>
      <div className="devTop">
        <div className="devLooks" role="group" aria-label={t("dev.lookAs")}>
          {LOOKS.map((other) => (
            <Button key={other} size="sm" tone="secondary" pressed={other === look} onClick={() => enter(dev.lookAs(other))}>
              {t(`dev.look.${other}`)}
            </Button>
          ))}
        </div>
        <Field label={t("nav.pickServer")} layout="inline">
          <Select value={server?.id ?? ""} disabled={!server} placeholder={t("servers.none")} options={servers.map(({ id, name, state }) => ({ value: id, label: name, hint: t(`state.${state}`) }))} onValueChange={setPicked} />
        </Field>
        <Field label={t("dev.slow")} layout="inline">
          <Switch checked={slow} onCheckedChange={(slow) => dev.setAnswers({ slow })} />
        </Field>
        <Field label={t("dev.fail")} layout="inline">
          <Switch checked={fail} onCheckedChange={(fail) => dev.setAnswers({ fail })} />
        </Field>
      </div>
      <Tabs className="devTabs" value={tab} onValueChange={setTab} panelShift={0}>
        <Tabs.List label={t("dev.title")}>
          {(["events", "pages", "data"] as const).map((name) => (
            <Tabs.Tab key={name} value={name}>
              {t(`dev.tab.${name}`)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="events">
          {EVENTS.map(({ title, icon, events }) => (
            <Group key={title} icon={ICONS[icon]} title={t(`dev.group.${title}`)}>
              {events.map((event) => (
                <Press key={event} disabled={!server || !dev.triggers[event].when(server)} onClick={() => server && dev.triggers[event].run(server)}>
                  {t(`dev.triggers.${event}`)}
                </Press>
              ))}
            </Group>
          ))}
        </Tabs.Panel>
        <Tabs.Panel value="pages">
          <Group icon={key} title={t("dev.group.setup")}>
            {SETUPS.map((kind) => (
              <Press key={kind} onClick={() => enter(dev.setup(kind), "/setup")}>
                {t(`dev.setup.${kind}`)}
              </Press>
            ))}
          </Group>
          <Group icon={user} title={t("dev.group.signIn")}>
            <Press onClick={() => enter(dev.givenPassword(), "/new-password")}>{t("dev.givenPassword")}</Press>
            {CODE_STEPS.map((kind) => (
              <Press
                key={kind}
                onClick={() => {
                  const { name, ...needed } = dev.waitForCode(kind);
                  enter(dev.session());
                  askForCode(name, needed);
                }}
              >
                {t(`dev.codeStep.${kind}`)}
              </Press>
            ))}
          </Group>
          <Group icon={link} title={t("dev.group.invite")}>
            {INVITES.map((kind) => (
              <Press key={kind} onClick={() => visitInvite(kind)}>
                {t(`dev.invite.${kind}`)}
              </Press>
            ))}
            {LINKS.map((kind) => (
              <Press key={kind} disabled={!server} onClick={() => server && visitJoin(dev.link(kind, server.id))}>
                {t(`dev.link.${kind}`)}
              </Press>
            ))}
            {(["side", "center"] as const).map((form) => (
              <Press key={form} disabled={!server} onClick={() => visitOwnLook(form)}>
                {t(`dev.joinLook.${form}`)}
              </Press>
            ))}
          </Group>
          <Group icon={link} title={t("dev.group.answer")}>
            {ANSWERS.map((kind) => (
              <Press key={kind} disabled={!server} onClick={() => server && visitJoin(`answer/${dev.answerPage(kind, server.id)}`)}>
                {t(`dev.answer.${kind}`)}
              </Press>
            ))}
          </Group>
          {PUBLIC.map(({ title, icon, kinds }) => (
            <Group key={title} icon={ICONS[icon]} title={t(`dev.group.${title}`)}>
              {kinds.map((kind) => (
                <Press key={kind} disabled={!server} onClick={() => visitPublic(kind)}>
                  {t(`dev.publicPage.${kind}`)}
                </Press>
              ))}
            </Group>
          ))}
          <Group icon={eyeOff} title={t("dev.group.missing")}>
            <Press onClick={() => visit(NOWHERE)}>{t("dev.missing")}</Press>
            <Press disabled={!server} onClick={() => server && visit(playerPath(server.id, "Nobody"), server.id)}>
              {t("dev.noPlayer")}
            </Press>
          </Group>
        </Tabs.Panel>
        <Tabs.Panel value="data">
          <Group icon={serverIcon} title={t("dev.group.servers")}>
            <Press onClick={dev.addServers}>{t("dev.addServers")}</Press>
            <Press
              disabled={!server}
              onClick={() => {
                dev.removeServers();
                enter(dev.session());
              }}
            >
              {t("dev.removeServers")}
            </Press>
          </Group>
          <Group icon={robot} title={t("setup.discord")}>
            {BOT_KINDS.map((kind) => (
              <Press key={kind} onClick={() => dev.bot(kind)}>
                {t(`dev.bot.${kind}`)}
              </Press>
            ))}
            <Press onClick={dev.botPublic}>{t("dev.botPublic")}</Press>
            <Press onClick={dev.botAddress}>{t("dev.botAddress")}</Press>
          </Group>
          <Group icon={user} title={t("dev.group.account")}>
            <Press disabled={!on || passwordNeeded()} onClick={() => setSession(dev.expirePassword())}>
              {t("dev.expirePassword")}
            </Press>
            <Press disabled={!on} onClick={() => setSession(dev.switchTwoFactor())}>
              {t("dev.switchTwoFactor")}
            </Press>
            <Press disabled={!on} onClick={dev.addSession}>
              {t("dev.addSession")}
            </Press>
            <Press
              disabled={!on}
              onClick={() => {
                dev.endSession();
                tell();
              }}
            >
              {t("dev.endSession")}
            </Press>
            <Press disabled={!on} onClick={dev.swapPerson}>
              {t("dev.swapPerson")}
            </Press>
            <Press onClick={dev.moveOwner}>{t("dev.moveOwner")}</Press>
            <Press
              onClick={() => {
                dev.swapPassword();
                tell();
              }}
            >
              {t("dev.swapPassword")}
            </Press>
          </Group>
          <Group icon={timeline} title={t("dev.group.live")}>
            <Press disabled={!live} onClick={dev.lose}>
              {t("dev.lose")}
            </Press>
            <Press onClick={dev.addActivity}>{t("dev.addActivity")}</Press>
            <Press pressed={unencrypted} onClick={() => useDev.setState({ unencrypted: !unencrypted })}>
              {t("dev.unencrypted")}
            </Press>
          </Group>
          <Button
            className="devReset"
            size="sm"
            tone="secondary"
            onClick={() => {
              dev.reset();
              useDev.setState({ unencrypted: false });
              enter(dev.session());
            }}
          >
            {t("dev.reset")}
          </Button>
        </Tabs.Panel>
      </Tabs>
    </Panel>
  );
}
