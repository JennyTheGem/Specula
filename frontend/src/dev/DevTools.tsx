import { useId, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useMatch, useNavigate } from "react-router";

import { can } from "../access";
import { dev as tools, type Account, type Session } from "../api";
import { lookOf, type InviteKind, type Look, type PublicKind, type SetupKind } from "../api/sampleDev";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { close as closeIcon } from "../components/beyond/icons/plain";
import { useMedia } from "../components/beyond/media/useBreakpoint";
import Button, { Switch } from "../components/beyond/primitives/button";
import Field from "../components/beyond/primitives/field";
import ScrollArea from "../components/beyond/primitives/scrollArea";
import Select from "../components/beyond/primitives/select";
import Sheet from "../components/beyond/primitives/sheet";
import { playerPath } from "../playerName";
import { passwordNeeded, setSession, startSession, useStore } from "../store";
import DevDiscord from "./DevDiscord";
import DevPublic from "./DevPublic";
import { restage, showDev, useDev } from "./open";
import "./dev.css";

// This file only loads in development.
const dev = tools!;

const LOOKS: Look[] = ["owner", "admin", "moderator", "helper", "signedOut", "setup"];
const INVITES: InviteKind[] = ["fresh", "soon", "expired", "used"];
const SETUPS: SetupKind[] = ["code", "wait", "open"];
const TRIGGERS = Object.keys(dev.triggers) as (keyof typeof dev.triggers)[];
const NOWHERE = "/servers/no-such-server";

const opener = () => document.querySelector<HTMLElement>("[data-dev-tools]") ?? document.querySelector("main");

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="devPart" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

const Buttons = ({ children }: { children: ReactNode }) => <div className="devPart__buttons">{children}</div>;
const Press = (props: ComponentProps<typeof Button>) => <Button size="sm" tone="secondary" focusableWhenDisabled {...props} />;

export default function DevTools() {
  const { t } = useTranslation();
  const titleId = useId();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const opened = useMatch("/servers/:id/*")?.params.id;
  const open = useDev((s) => s.open);
  // Beside the panel the page still needs its 75rem for the wide layout.
  const sheet = useMedia("(max-width: 95rem)");
  const session = useStore((s) => s.session);
  const servers = useSyncExternalStore(dev.subscribe, dev.servers);
  const { fail, slow } = useSyncExternalStore(dev.subscribe, dev.answers);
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

  const visit = (to: string, may: (account: Account) => boolean = () => true) => {
    const now = dev.session();
    if (now.status === "signedIn" && may(now.account)) go(to);
    else enter(dev.lookAs("owner"), to);
  };

  const visitInvite = (kind: InviteKind) => {
    const token = dev.invite(kind, server?.id ?? "");
    restage();
    go(`/join/${token}`);
  };

  const visitOwnLook = (form: "side" | "center") => {
    if (!server) return;
    dev.joinLook(server.id, form);
    visitInvite("fresh");
  };

  const visitPublic = (kind: PublicKind) => {
    go(dev.publicPage(kind, server?.id ?? ""));
    // A status page looks the same to everyone.
    if (kind.startsWith("status")) return restage();
    // Only once the page is there: a new session on the old one would be sent elsewhere.
    setTimeout(() => {
      startSession(dev.lookAs(kind === "mapMember" ? "owner" : "signedOut"));
      restage();
    });
  };

  const page = (label: string, to: string, onClick: () => void, current = pathname === to) => (
    <Press key={to} className={current ? "beyBtn--active" : undefined} aria-current={current ? "page" : undefined} onClick={onClick}>
      {label}
    </Press>
  );
  const base = `/servers/${server?.id}`;
  const someone = server && (server.online.at(0)?.name ?? server.whitelist.at(0) ?? server.requests.at(0)?.name);
  const look = lookOf(session ?? dev.session());

  const content = (
    <>
      <Part title={t("dev.lookAs")}>
        <Buttons>
          {LOOKS.map((other) => (
            <Press key={other} pressed={other === look} onClick={() => enter(dev.lookAs(other))}>
              {t(`dev.look.${other}`)}
            </Press>
          ))}
        </Buttons>
      </Part>
      <Part title={t("dev.pages")}>
        <Field label={t("nav.pickServer")}>
          <Select value={server?.id ?? ""} disabled={!server} placeholder={t("servers.none")} options={servers.map(({ id, name, state }) => ({ value: id, label: name, hint: t(`state.${state}`) }))} onValueChange={setPicked} />
        </Field>
        <Buttons>
          {server && (
            <>
              {page(t("nav.overview"), base, () => visit(base, (a) => can(a, server.id, "answer")))}
              {page(t("nav.console"), `${base}/console`, () => visit(`${base}/console`, (a) => can(a, server.id, "manage")))}
              {page(t("nav.players"), `${base}/players`, () => visit(`${base}/players`, (a) => can(a, server.id, "answer")))}
              {someone && page(t("dev.player"), playerPath(server.id, someone), () => visit(playerPath(server.id, someone), (a) => can(a, server.id, "answer")))}
              {page(t("dev.noPlayer"), playerPath(server.id, "Nobody"), () => visit(playerPath(server.id, "Nobody"), (a) => can(a, server.id, "answer")))}
              {page(t("map.title"), `${base}/map`, () => visit(`${base}/map`, (a) => can(a, server.id, "answer")))}
              {page(t("discord.title"), `${base}/discord`, () => visit(`${base}/discord`, (a) => can(a, server.id, "manage")))}
              {page(t("settings.server.title"), `${base}/settings`, () => visit(`${base}/settings`, (a) => can(a, server.id, "manage")))}
              {(["minecraft", "backups", "schedule", "countdown", "pages"] as const).map((tab) => page(t(`settings.server.${tab}`), `${base}/settings/${tab}`, () => visit(`${base}/settings/${tab}`, (a) => can(a, server.id, "manage"))))}
            </>
          )}
          {page(t("nav.servers"), "/servers", () => visit("/servers"))}
          {page(t("dev.missing"), NOWHERE, () => visit(NOWHERE))}
          {page(t("accounts.title"), "/accounts", () => visit("/accounts", (a) => a.admin))}
          {page(t("activity.title"), "/activity", () => visit("/activity", (a) => a.admin))}
          {page(t("account.title"), "/account", () => visit("/account"))}
          {page(t("settings.title"), "/settings", () => visit("/settings"))}
          {page(t("login.title"), "/login", () => enter(dev.lookAs("signedOut"), "/login"))}
          {SETUPS.map((kind) => page(t(`dev.setup.${kind}`), kind, () => enter(dev.setup(kind), "/setup"), false))}
          {INVITES.map((kind) => page(t(`dev.invite.${kind}`), kind, () => visitInvite(kind), pathname.startsWith(`/join/${kind}-`)))}
          {server && (["side", "center"] as const).map((form) => page(t(`dev.joinLook.${form}`), form, () => visitOwnLook(form), false))}
        </Buttons>
      </Part>
      {server && (
        <Part title={t("dev.publicPages", { name: server.name })}>
          <DevPublic onOpen={visitPublic} />
        </Part>
      )}
      <Part title={t("setup.discord")}>
        <DevDiscord onShow={dev.bot} />
      </Part>
      <Part title={server ? t("dev.triggerOn", { name: server.name }) : t("dev.trigger")}>
        <Buttons>
          {TRIGGERS.map((key) => {
            const { when, run } = dev.triggers[key];
            return (
              <Press key={key} disabled={!server || !when(server)} onClick={() => server && run(server)}>
                {t(`dev.triggers.${key}`)}
              </Press>
            );
          })}
        </Buttons>
      </Part>
      <Part title={t("dev.answers")}>
        <Field label={t("dev.fail")} layout="inline">
          <Switch checked={fail} onCheckedChange={(on) => dev.setAnswers({ fail: on })} />
        </Field>
        <Field label={t("dev.slow")} layout="inline">
          <Switch checked={slow} onCheckedChange={(on) => dev.setAnswers({ slow: on })} />
        </Field>
      </Part>
      <Part title={t("dev.data")}>
        <Buttons>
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
          <Press disabled={session?.status !== "signedIn" || passwordNeeded()} onClick={() => setSession(dev.expirePassword())}>
            {t("dev.expirePassword")}
          </Press>
          <Press disabled={session?.status !== "signedIn"} onClick={dev.lose}>
            {t("dev.lose")}
          </Press>
          <Press disabled={session?.status !== "signedIn"} onClick={dev.addSession}>
            {t("dev.addSession")}
          </Press>
          <Press disabled={session?.status !== "signedIn"} onClick={dev.endSession}>
            {t("dev.endSession")}
          </Press>
          <Press onClick={dev.moveOwner}>{t("dev.moveOwner")}</Press>
          <Press onClick={dev.addActivity}>{t("dev.addActivity")}</Press>
          <Press
            onClick={() => {
              dev.reset();
              enter(dev.session());
            }}
          >
            {t("dev.reset")}
          </Press>
        </Buttons>
      </Part>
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
