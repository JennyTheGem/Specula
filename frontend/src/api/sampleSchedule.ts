import { comingRuns, nextRun, type Job, type NextJob, type Run, type Skipped, type SkipReason } from "../schedule";
import type { Server } from "./types";

type Hands = {
  get: (id: string) => Server;
  isWriting: (id: string) => boolean;
  /** Starts the countdown of a run. */
  count: (id: string, run: Run, seconds: number) => void;
  /** Does it at once. */
  act: (id: string, run: Run) => void;
  setNext: (id: string, next: NextJob | null) => void;
  /** Other jobs are skipped now. */
  skippedChanged: (id: string) => void;
};

const MINUTE = 60_000;
/** A browser wakes a hidden page once a minute. Later than this a job is missed. */
const LATE = 2 * MINUTE;

type Plan = {
  jobs: Job[];
  /** The next moment of each job that is on. */
  next: Map<string, number>;
  skipped: Map<string, Skipped>;
  /** The run a countdown is for. */
  counting: Run | null;
  timer?: ReturnType<typeof setTimeout>;
};

const sameTimes = (a: Job, b: Job | undefined) => a.on === b?.on && a.time === b.time && a.days.join() === b.days.join();

/** Runs the planned jobs of every server. */
export function createSchedules(timeZone: string, { get, isWriting, count, act, setNext, skippedChanged }: Hands) {
  const plans = new Map<string, Plan>();

  /** Does or skips a run that has begun. False when it has to wait. */
  function handle(id: string, plan: Plan, run: Run, now: number) {
    const { countdown, state } = get(id);
    const { at, begin, jobs } = run;
    const online = state === "online";
    const over = (why?: SkipReason) => {
      for (const { id: job, action } of jobs) {
        // A stopped server still gets its backup.
        if (why && !(why === "stopped" && action === "backup")) plan.skipped.set(job, { job, at, why });
        else plan.skipped.delete(job);
      }
      return true;
    };
    if (online && begin < at ? now >= at : now - at > LATE) return over("missed");
    if (countdown) return over("countdown");
    if (isWriting(id)) return over("backup");
    if (online && at > now) {
      // Shorter when the server or the job came late.
      count(id, run, Math.ceil((at - now) / 1000));
      plan.counting = run;
      return over();
    }
    if (at > now) return false;
    if (online || run.action === "backup") act(id, run);
    return over(online ? undefined : "stopped");
  }

  /** Looks what is due, and when to look again. */
  function look(id: string) {
    const plan = plans.get(id);
    if (!plan) return;
    clearTimeout(plan.timer);
    const now = Date.now();
    const before = JSON.stringify([...plan.skipped.values()]);
    if (plan.counting && plan.counting.at <= now) plan.counting = null;
    let runs = comingRuns(plan.jobs, plan.next);
    for (let due = true; due; ) {
      due = false;
      for (const run of runs) {
        if (run.begin > now || !handle(id, plan, run, now)) continue;
        for (const job of run.jobs) plan.next.set(job.id, nextRun(job, run.at, timeZone));
        due = true;
      }
      if (due) runs = comingRuns(plan.jobs, plan.next);
    }
    const [first] = runs;
    setNext(id, first ? { action: first.action, at: first.at, timeZone } : null);
    if (JSON.stringify([...plan.skipped.values()]) !== before) skippedChanged(id);
    const wake = Math.min(...runs.map(({ begin, at }) => (begin > now ? begin : at)), plan.counting?.at ?? Infinity);
    // In small steps, so a machine that slept or a clock that was set does not matter.
    if (wake < Infinity) plan.timer = setTimeout(() => look(id), Math.min(wake - now, MINUTE));
  }

  const forget = (id: string) => {
    clearTimeout(plans.get(id)?.timer);
    plans.delete(id);
  };

  return {
    look,
    forget,
    of: (id: string) => ({ jobs: plans.get(id)?.jobs ?? [], skipped: [...(plans.get(id)?.skipped.values() ?? [])] }),
    save(id: string, jobs: Job[], first: Skipped[] = []) {
      look(id);
      const old = plans.get(id);
      const now = Date.now();
      const next = new Map<string, number>();
      for (const job of jobs.filter((one) => one.on)) {
        const kept = sameTimes(job, old?.jobs.find((one) => one.id === job.id)) ? old?.next.get(job.id) : undefined;
        // A countdown that runs has this one covered.
        const covered = old?.counting?.jobs.some((one) => one.id === job.id) ? old.counting.at : now;
        next.set(job.id, kept ?? nextRun(job, Math.max(now, covered), timeZone));
      }
      const known = old ? [...old.skipped.values()] : first;
      const skipped = new Map(known.filter(({ job }) => jobs.some((one) => one.id === job)).map((one) => [one.job, one]));
      clearTimeout(old?.timer);
      plans.set(id, { jobs, next, skipped, counting: old?.counting ?? null });
      look(id);
    },
    /** Its countdown was cancelled, or a backup by hand took its place. */
    cancelled(id: string) {
      const plan = plans.get(id);
      if (plan) plan.counting = null;
    },
    /** The server went down and its countdown ended with it. A backup is still due. */
    interrupted(id: string) {
      const plan = plans.get(id);
      const run = plan?.counting;
      if (!plan || !run) return;
      plan.counting = null;
      const same = run.jobs.filter((job) => sameTimes(job, plan.jobs.find((one) => one.id === job.id)));
      if (run.action === "backup") for (const { id: job } of same) plan.next.set(job, run.at);
      look(id);
    },
    /** For the dev tools: the next run comes in this many seconds. */
    hurry(id: string, seconds: number) {
      const plan = plans.get(id);
      const [first] = plan ? comingRuns(plan.jobs, plan.next) : [];
      if (!plan || !first) return;
      for (const job of first.jobs) plan.next.set(job.id, Date.now() + seconds * 1000);
      look(id);
    },
  };
}
