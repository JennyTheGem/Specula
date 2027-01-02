import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, ApiError, type NewServer } from "../api";
import { firstValues } from "../newServer";
import { nameProblem } from "../serverRules";
import { useRunning, useStore } from "../store";
import { useLive } from "../useLive";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Failed from "./Failed";
import Loading, { LoadingForm } from "./Loading";
import ServerFields from "./ServerFields";

const KEY = "servers/add";
const askHost = () => api.setupInfo();

function Form({ busy, onClose }: { busy: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const { data: host, failed, again, trying } = useLive(askHost, undefined, null);
  const [typed, setTyped] = useState<NewServer | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");

  // The name comes first.
  useLayoutEffect(() => {
    if (host) form.current?.querySelector("input")?.focus();
  }, [host]);

  const values = typed ?? (host && firstValues(host));

  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || !values) return;
    const wanted = values.name.trim();
    const problem = nameProblem(wanted, servers);
    if (problem) return setError(t(problem));
    const failed = (error: unknown) => {
      const code = error instanceof ApiError && error.code;
      // Someone else was faster. It stands at the field.
      if (code === "taken") return void setError(t("servers.nameTaken"));
      return t(code === "portsFull" ? "servers.addPortsFull" : "servers.addFailed");
    };
    const added = await run(KEY, "add", () => api.addServer({ ...values, name: wanted }), { done: t("servers.added", { name: wanted }), failed });
    if (added) onClose();
  };

  return (
    <form ref={form} className="stack" onSubmit={add} noValidate>
      {host && values ? (
        <ServerFields
          host={host}
          value={values}
          nameError={error || undefined}
          others={servers.reduce((sum, s) => sum + s.memory.saved, 0)}
          onChange={(next) => {
            setTyped(next);
            setError("");
          }}
        />
      ) : failed ? (
        <Failed again={again} trying={trying} />
      ) : (
        <Loading label={t("servers.addLoading")}>
          <LoadingForm count={3} button={false} />
        </Loading>
      )}
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClick={onClose}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"} disabled={!values} focusableWhenDisabled>
          {t("servers.add")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

/** The button and its form. */
export default function AddServer() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const busy = useRunning()(KEY) !== undefined;
  const close = () => setOpen(false);

  return (
    <>
      <Button tone="secondary" status={busy && !open ? "loading" : "idle"} onClick={() => setOpen(true)}>
        {t("servers.add")}
      </Button>
      <Dialog open={open} onClose={close} dismissible={!busy} title={t("servers.addTitle")}>
        <Form busy={busy} onClose={close} />
      </Dialog>
    </>
  );
}
