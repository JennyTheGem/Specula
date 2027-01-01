// Was exactly this commit green on the branch test? Then main does not test it again. Anything unclear is a no.
// Usage on GitHub only: node scripts/already-tested.mjs
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function alreadyTested({ GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_TOKEN }, ask = fetch) {
  try {
    if (!/^[0-9a-f]{40}$/.test(GITHUB_SHA)) return false;
    const query = new URLSearchParams({ head_sha: GITHUB_SHA, branch: "test", event: "push", status: "success" });
    const answer = await ask(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/workflows/test-branch.yml/runs?${query}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${GITHUB_TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!answer.ok) throw new Error(`GitHub says ${answer.status}`);
    const { workflow_runs: runs } = await answer.json();
    return runs.some((run) => run.head_sha === GITHUB_SHA && run.head_branch === "test" && run.event === "push" && run.status === "completed" && run.conclusion === "success");
  } catch (error) {
    console.log(`Not clear, so everything is tested: ${error.message}`);
    return false;
  }
}

// The Node that GitHub brings may not know import.meta.main.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tested = await alreadyTested(process.env);
  console.log(tested ? "This commit was green on the branch test, so it is not tested again." : "Everything is tested.");
  if (tested) appendFileSync(process.env.GITHUB_OUTPUT, "tested=yes\n");
}
