// Only scheduled events may dispatch. HTTP requests keep the original static asset routing.
const workflow = "https://api.github.com/repos/pisipite/pasztra-tech/actions/workflows/deploy-pages.yml";
const maxAge = 30 * 60_000;

export async function refreshIfDue(token, now = Date.now(), fetcher = fetch) {
  if (!token) throw new Error("Hiányzik a PASZTRA_DISPATCH_TOKEN Worker secret.");
  async function github(path, options) {
    const response = await fetcher(workflow + path, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "pasztra-refresh-watchdog",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) throw new Error(`GitHub ${options.method}: HTTP ${response.status}.`);
    return response;
  }
  // A normal job times out after 25 minutes. Bound the search so an orphaned
  // queue entry from hours ago can't prevent new (non-forced) collections forever.
  const query = new URLSearchParams({ branch: "main", created: `>=${new Date(now - 90 * 60_000).toISOString()}`, per_page: "100" });
  const response = await github(`/runs?${query}`, { method: "GET", cache: "no-store" });
  const { workflow_runs: runs } = await response.json();
  if (!Array.isArray(runs)) throw new Error("Érvénytelen GitHub futáslista.");

  // All non-translation runs of this workflow collect the measurements.
  // Don't evict an already pending translation from the shared Actions concurrency group.
  // A translation currently executing can finish normally before our queued collection.
  const translates = (run) => run.display_title === "Hírfordítás";
  if (runs.some((run) => run.status !== "completed" && !(translates(run) && run.status === "in_progress"))) return "active";
  if (runs.some((run) => {
    if (translates(run) || run.conclusion !== "success") return false;
    const age = now - Date.parse(run.run_started_at ?? run.created_at);
    return age >= 0 && age < maxAge;
  })) return "fresh";

  await github("/dispatches", {
    method: "POST",
    body: JSON.stringify({ ref: "main", inputs: { background_refresh: "true" } }),
  });
  return "dispatched";
}

export default {
  fetch(request, env) { return env.ASSETS.fetch(request); },
  async scheduled(_event, env) {
    const status = await refreshIfDue(env.PASZTRA_DISPATCH_TOKEN);
    console.log(`Pasztra időzített adatfrissítés: ${status}`);
  },
};
