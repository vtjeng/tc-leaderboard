export const PATHS = ["leaderboard/data.json", "leaderboard/phase2/data.json", "leaderboard/grandfathered.json"];
const API = "https://api.github.com/repos/";
const TARGET = "vtjeng/tc-leaderboard";
export async function github(path, token, options = {}) {
  const response = await fetch(API + path, {
    ...options,
    headers: { Accept: "application/vnd.github+json", "User-Agent": "tc-leaderboard-watch",
      "X-GitHub-Api-Version": "2026-03-10",
      ...(token ? { Authorization: "Bearer " + token } : {}), ...options.headers },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error("GitHub " + response.status + " for " + path + ": " + (detail.message || response.statusText));
  }
  return response.status === 204 ? null : response.json();
}
export async function fingerprint(token) {
  // File-specific commit IDs detect edits AND reverted edits; all history is rebuilt.
  const versions = await Promise.all(PATHS.map(async path => {
    const commits = await github("davidbau/mazesofmenace/commits?per_page=1&path=" + encodeURIComponent(path), token);
    if (!commits[0]?.sha) throw new Error("No upstream history for " + path);
    return commits[0].sha;
  }));
  return versions.join(":");
}
export async function tick(state, save, token, api = github, source = fingerprint, now = Date.now()) {
  if (!token) throw new Error("Missing GITHUB_TOKEN secret");
  state.lastCheck = new Date(now).toISOString();
  if (state.pending) {
    const p = state.pending;
    const runs = await api(TARGET + "/actions/workflows/update.yml/runs?event=workflow_dispatch&per_page=100", token);
    const run = runs.workflow_runs.find(r => r.display_title === "Source watch " + p.id);
    if (!run) {
      if (now - p.created < 30 * 60000) { await save(state); return "waiting-for-run"; }
      // A lost/ambiguous dispatch is retried; a duplicate rebuild is harmless.
      state.pending = null;
      await save(state);
    } else if (run.status !== "completed") {
      state.runUrl = run.html_url;
      await save(state);
      return "running";
    } else {
      state.runUrl = run.html_url;
      state.lastConclusion = run.conclusion;
      state.pending = null;
      if (run.conclusion === "success") {
        state.processed = p.version;
        state.lastSuccess = new Date(now).toISOString();
        state.failures = 0;
      } else {
        state.failures = (state.failures || 0) + 1;
        state.retryAfter = now + Math.min(60, 5 * 2 ** Math.min(state.failures - 1, 4)) * 60000;
      }
      await save(state);
    }
  }
  if ((state.retryAfter || 0) > now) return "backoff";
  const version = await source(token);
  state.observed = version;
  if (version === state.processed) { await save(state); return "unchanged"; }
  const id = crypto.randomUUID();
  // Persist BEFORE dispatch, so a restart cannot forget a possibly accepted request.
  state.pending = { id, version, created: now };
  await save(state);
  await api(TARGET + "/actions/workflows/update.yml/dispatches", token, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { watch_id: id } })
  });
  return "dispatched";
}
