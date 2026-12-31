/**
 * How a call to the Docker helper can fail.
 * missing: no server of ours with this id. exists: its name is taken. runs: only for one that stands still. outdated: made with an older template or its network is gone, remove it and create it again.
 * refused: a value the helper does not take, see field. That is port too when there are as many servers as ports. port: another program has it. docker: Docker does not answer. old: Docker is older than 26 and cannot do any of this. image: could not be loaded.
 * folder: the data of this server is not there. busy: too many logs are open. failed: anything else, the helper's log says more.
 */
export const PROBLEMS = { missing: 404, exists: 409, runs: 409, outdated: 409, refused: 400, port: 409, docker: 503, old: 503, image: 502, folder: 409, busy: 429, failed: 500 } as const;
export type Problem = keyof typeof PROBLEMS;

/** Its message is only for the helper's log and never holds text of Docker. */
export class HelperProblem extends Error {
  readonly problem: Problem;
  readonly field: string | null;
  constructor(problem: Problem, why: string, field: string | null = null) {
    super(why);
    this.problem = problem;
    this.field = field;
  }
}
