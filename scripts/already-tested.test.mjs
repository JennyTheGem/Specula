import { expect, test } from "vitest";
import { alreadyTested } from "./already-tested.mjs";

const sha = "a".repeat(40);
const env = { GITHUB_API_URL: "https://api.example.org", GITHUB_REPOSITORY: "olivia/specula", GITHUB_SHA: sha, GITHUB_TOKEN: "<token>" };
const green = { head_sha: sha, head_branch: "test", event: "push", status: "completed", conclusion: "success" };
const says = (...runs) => async () => Response.json({ workflow_runs: runs });

test("only a green run of exactly this commit on the branch test counts", async () => {
  expect(await alreadyTested(env, says({ ...green, conclusion: "failure" }, green))).toBe(true);
  expect(await alreadyTested(env, says())).toBe(false);
  for (const other of [{ conclusion: "failure" }, { conclusion: "cancelled" }, { conclusion: null, status: "in_progress" }, { head_sha: "b".repeat(40) }, { head_branch: "main" }, { event: "pull_request" }])
    expect(await alreadyTested(env, says({ ...green, ...other })), JSON.stringify(other)).toBe(false);
});

test("anything unclear is a no", async () => {
  const answers = [
    async () => Response.json({ workflow_runs: [green] }, { status: 403 }),
    async () => new Response("<html>"),
    async () => Response.json({}),
    async () => Response.json(null),
    async () => { throw new TypeError("fetch failed"); },
  ];
  for (const answer of answers) expect(await alreadyTested(env, answer)).toBe(false);
  for (const GITHUB_SHA of [undefined, "", "main"]) expect(await alreadyTested({ ...env, GITHUB_SHA }, says({ ...green, head_sha: GITHUB_SHA }))).toBe(false);
});

test("it asks for this commit alone, with the token in the header only", async () => {
  let asked;
  await alreadyTested(env, async (...call) => { asked = call; return Response.json({ workflow_runs: [] }); });
  expect(asked[0]).toBe(`https://api.example.org/repos/olivia/specula/actions/workflows/test-branch.yml/runs?head_sha=${sha}&branch=test&event=push&status=success`);
  expect(asked[1].headers.authorization).toBe("Bearer <token>");
});
