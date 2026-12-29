import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import worker, { refreshIfDue } from "../workers/refresh-watchdog.mjs";

const now = Date.parse("2026-12-28T17:08:00Z");
function run(minutesAgo, patch = {}) {
  return { display_title: "Adatfrissítés", status: "completed", conclusion: "success",
    run_started_at: new Date(now - minutesAgo * 60_000).toISOString(), ...patch };
}
async function check(runs, expected) {
  const methods = [];
  const result = await refreshIfDue("test-token", now, async (address, options) => {
    methods.push(options.method);
    const url = new URL(address);
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    assert.equal(options.redirect, "error");
    if (options.method === "GET") {
      assert.equal(url.pathname, "/repos/pisipite/pasztra-tech/actions/workflows/deploy-pages.yml/runs");
      assert.equal(url.searchParams.get("branch"), "main");
      assert.equal(Date.parse(url.searchParams.get("created").slice(2)), now - 90 * 60_000);
      return Response.json({ workflow_runs: runs });
    }
    assert.equal(url.pathname, "/repos/pisipite/pasztra-tech/actions/workflows/deploy-pages.yml/dispatches");
    assert.deepEqual(JSON.parse(options.body), { ref: "main", inputs: { background_refresh: "true" } });
    return new Response(null, { status: 204 });
  });
  assert.equal(result, expected);
  assert.deepEqual(methods, expected === "dispatched" ? ["GET", "POST"] : ["GET"]);
}

test("the unattended clock checks every quarter hour, without an HTTP request", async () => {
  const config = JSON.parse((await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8")).replace(/^\s*\/\/.*$/gm, ""));
  assert.equal(config.main, "./workers/refresh-watchdog.mjs");
  assert.deepEqual(config.triggers.crons, ["8,23,38,53 * * * *"]);
  assert.equal(typeof worker.scheduled, "function");
  await check([], "dispatched");
  await check([run(30)], "dispatched");
  await check([run(29)], "fresh");
});

test("a recent translation or failed collection is not evidence of fresh data", async () => {
  await check([run(2, { display_title: "Hírfordítás" }), run(8, { conclusion: "failure" }), run(46)], "dispatched");
  await check([run(4, { display_title: "Automatikus adatfrissítés (Cloudflare)" })], "fresh");
});

test("a full unattended day still gets a collection in every hour if the native scheduler is silent", async () => {
  let latestStart = null;
  const starts = [];
  for (let minute = 8; minute < 24 * 60; minute += 15) {
    const tick = Date.UTC(2026, 11, 28, 0, minute);
    await refreshIfDue("test", tick, async (_url, options) => {
      if (options.method === "GET") return Response.json({ workflow_runs: latestStart === null ? [] :
        [run(0, { display_title: "Automatikus adatfrissítés (Cloudflare)", run_started_at: new Date(latestStart).toISOString() })] });
      latestStart = tick + 60_000; // runner starts one minute after dispatch and finishes before the next tick
      starts.push(minute + 1);
      return new Response(null, { status: 204 });
    });
  }
  assert.equal(new Set(starts.map((minute) => Math.floor(minute / 60))).size, 24);
  assert.ok(starts.slice(1).every((minute, i) => minute - starts[i] <= 45));
});

test("don't duplicate a collection or replace a queued translation", async () => {
  for (const status of ["in_progress", "queued", "pending", "waiting", "requested"]) {
    await check([run(10, { status, conclusion: null })], "active");
  }
  await check([run(2, { status: "pending", display_title: "Hírfordítás" })], "active");
  await check([run(2, { status: "in_progress", display_title: "Hírfordítás" }), run(61)], "dispatched");
});

test("when credentials or the GitHub run list fail, don't blindly dispatch", async () => {
  await assert.rejects(refreshIfDue("", now, assert.fail), /PASZTRA_DISPATCH_TOKEN/);
  for (const response of [new Response(null, { status: 403 }), Response.json({})]) {
    await assert.rejects(refreshIfDue("test", now, async (_url, options) => {
      assert.equal(options.method, "GET");
      return response;
    }), /HTTP 403|futáslista/);
  }
  await assert.rejects(refreshIfDue("test", now, async (_url, options) => options.method === "GET"
    ? Response.json({ workflow_runs: [] }) : new Response(null, { status: 422 })), /POST: HTTP 422/);
});

test("HTTP traffic still goes to static assets, never to the refresh trigger", async () => {
  const request = new Request("https://example.test/refresh", { method: "POST" });
  const assetResponse = new Response(null, { status: 404 });
  const env = { ASSETS: { fetch(req) { assert.equal(req, request); return assetResponse; } } };
  assert.equal(await worker.fetch(request, env), assetResponse);
});
