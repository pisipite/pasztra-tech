import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { accessClient, assemblePrivatePublication, checkTarget, inspectWorker, preparePrivatePublication, verifyPrivatePublication, workerTarget } from "../scripts/cloudflare-publication.mjs";
import { dashboardAsset, digest, manifestName } from "../scripts/publication-data.mjs";
import { historyAsset, historyKey, restoreHistory, sealHistory } from "../scripts/private-history.mjs";

const target = workerTarget("https://pasztra-tech.example.workers.dev/");
const key = Buffer.alloc(32, 7);
const credentials = { clientId: "test-id", clientSecret: "test-secret" };
const accountId = "0123456789abcdef0123456789abcdef";
const login = "https://example.cloudflareaccess.com/cdn-cgi/access/login/worker";
const probeAsset = "data/pasztra-access-check.json";

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "pasztra-worker-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function put(root, path, value) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, value);
}

function worker(routes, { publicPath, rejectsToken, requests = [] } = {}) {
  return accessClient(target, { ...credentials, fetcher: async (targetUrl, options) => {
    const path = new URL(targetUrl).pathname.replace(/^\//, "");
    const headers = new Headers(options.headers);
    const authenticated = headers.has("CF-Access-Client-Id");
    requests.push({ path, authenticated });
    assert.equal(options.redirect, "manual");
    if (authenticated) {
      assert.equal(headers.get("CF-Access-Client-Id"), credentials.clientId);
      assert.equal(headers.get("CF-Access-Client-Secret"), credentials.clientSecret);
      if (rejectsToken) return Response.redirect(login, 302);
    } else {
      assert.equal(headers.has("CF-Access-Client-Secret"), false);
      if (path !== publicPath) return Response.redirect(login, 302);
    }
    if (!Object.hasOwn(routes, path)) return new Response(null, { status: 404 });
    const body = routes[path];
    return typeof body === "function" ? body() : new Response(body);
  } });
}

const canary = { "": "<p>Public-free fixture</p>", [probeAsset]: '{"application":"pasztra-tech","stage":"probe"}' };

async function liveRelease(t) {
  const root = await workspace(t);
  const dashboard = '{"source":"live"}';
  const manifest = {
    schemaVersion: 1, buildCommit: "abc123", publishedAt: "2026-12-13T10:01:00Z",
    files: [{ path: dashboardAsset, sha256: digest(dashboard) }],
  };
  await put(root, `dist/${manifestName}`, JSON.stringify(manifest));
  return {
    root, manifest, oldManifest: { ...manifest, publishedAt: "2026-12-13T10:00:00Z" },
    routes: {
      "": "<p>Védett dashboard</p>",
      [probeAsset]: '{"application":"pasztra-tech","stage":"live"}',
      [historyAsset]: "history fixture",
      [dashboardAsset]: dashboard,
    },
  };
}

test("Worker addresses must be direct HTTPS workers.dev origins", () => {
  for (const bad of [undefined, "https://example.invalid", "https://example.workers.dev", "https://extra.worker.sub.workers.dev",
    "https://x@y.z.workers.dev", "https://worker.team.workers.dev/data/", "http://worker.team.workers.dev", "https://worker.team.workers.dev:3000"]) {
    assert.throws(() => workerTarget(bad), /CLOUDFLARE_WORKER_URL/);
  }
  assert.equal(target.name, "pasztra-tech");
  assert.equal(target.accountSubdomain, "example");
});

test("the first deploy requires the account to match before producing a harmless probe", async (t) => {
  const root = await workspace(t), output = join(root, "output");
  const requests = [];
  const client = worker({ "": "Hello World!", [probeAsset]: "Hello World!" }, { requests });
  const config = { root, output, accountId, apiToken: "test-deploy-token" };
  await assert.rejects(checkTarget(client, { ...config, fetcher: async () => Response.json({
    success: true, result: { subdomain: "another-account" },
  }) }), /eltér/);
  assert.equal(requests.length, 0);
  await checkTarget(client, { ...config, fetcher: async (url, options) => {
    assert.equal(new URL(url).hostname, "api.cloudflare.com");
    assert.equal(options.headers.Authorization, "Bearer test-deploy-token");
    assert.equal(options.headers["CF-Access-Client-Secret"], undefined);
    return Response.json({ success: true, result: { subdomain: "example" } });
  } });
  assert.match(await readFile(output, "utf8"), /worker_name=pasztra-tech\nbootstrap=true\nprobe_required=true/);
  assert.match(await readFile(join(root, ".cloudflare-probe", probeAsset), "utf8"), /"stage":"probe"/);
  await assert.rejects(readFile(join(root, ".cloudflare-probe/data/personal-sensor.json")), { code: "ENOENT" });
});

test("unauthenticated static JSON or a non-working service token stops the migration", async () => {
  await assert.rejects(inspectWorker(worker(canary, { publicPath: probeAsset })), /nem kért belépést/);
  await assert.rejects(inspectWorker(worker(canary, { rejectsToken: true })), /szolgáltatási tokenje nem éri el/);
  const requests = [];
  const client = worker(canary, { requests });
  assert.throws(() => client.authenticated("https://example.invalid"), /másik címre/);
  assert.equal(requests.length, 0);
});

test("private collector state is authenticated and restored only with the right key", async (t) => {
  const from = await workspace(t), empty = await workspace(t);
  const file = "personal-sensor.json";
  await put(from, file, '{"temperature":12.3}');
  await put(from, "sungrow-days/2026-12-10.json", '{"points":[]}');
  await put(from, "do-not-export.json", '{"type":"unrelated configuration"}');
  assert.deepEqual(historyKey(key.toString("base64")), key);
  assert.throws(() => historyKey("123"), /PASZTRA_HISTORY_KEY/);
  const sealed = await sealHistory(from, key);
  assert.notDeepEqual(await sealHistory(from, key), sealed);
  await assert.rejects(restoreHistory(empty, sealed, Buffer.alloc(32, 9)), /nem fejthető/);
  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 1] ^= 1;
  await assert.rejects(restoreHistory(empty, tampered, key), /nem fejthető/);
  await assert.rejects(readFile(join(empty, file)), { code: "ENOENT" });
  await restoreHistory(empty, sealed, key);
  assert.equal(await readFile(join(empty, file), "utf8"), '{"temperature":12.3}');
  assert.equal(await readFile(join(empty, "sungrow-days/2026-12-10.json"), "utf8"), '{"points":[]}');
  await assert.rejects(readFile(join(empty, "do-not-export.json")), { code: "ENOENT" });
});

test("migration reads Pages only after the static probe, then accepts only the protected publication", async (t) => {
  const root = await workspace(t), next = await workspace(t);
  const paths = {
    "data/dashboard-today.json": '{"source":"live","updatedAt":"2026-12-11T12:00:00Z"}',
    "data/energy-news.json": '{"items":[{"titleHu":"Megőrzött fordítás"}]}',
    "data/personal-sensor.json": '{"sensorId":"sample","points":[]}',
  };
  const manifest = { schemaVersion: 1, files: Object.entries(paths).map(([path, value]) => ({ path, sha256: digest(value) })) };
  const legacyFetch = async (targetUrl, options) => {
    const url = new URL(targetUrl);
    assert.equal(url.origin, "https://owner.github.io");
    assert.equal(new Headers(options.headers).has("CF-Access-Client-Secret"), false);
    const path = url.pathname.replace("/site/", "");
    return path === "publication.json" ? Response.json(manifest) : new Response(paths[path]);
  };
  const legacy = { root, key, bootstrap: true, repository: "owner/site", legacyFetch };
  await assert.rejects(preparePrivatePublication(worker({ "": "Hello World!", [probeAsset]: "Hello World!" }), legacy), /próbája még nem sikerült/);
  await preparePrivatePublication(worker(canary), { ...legacy, translation: true });
  assert.match(await readFile(join(root, "public/config.js"), "utf8"), /mode: "live"/);
  await put(root, "dist/index.html", "<p>Védett dashboard</p>");
  await put(root, ".data-history/personal-sensor.json", '{"archive":"minta"}');
  const release = await assemblePrivatePublication({ root, commit: "abc123", key });
  const routes = {
    "": "<p>Védett dashboard</p>", ...paths,
    [probeAsset]: await readFile(join(root, "dist", probeAsset)),
    [historyAsset]: await readFile(join(root, "dist", historyAsset)),
    "publication.json": JSON.stringify(release),
  };
  await assert.rejects(verifyPrivatePublication(worker(routes, { publicPath: "data/personal-sensor.json" }), { root }), /nem kért belépést/);
  const summary = join(root, "summary.md");
  await verifyPrivatePublication(worker(routes), {
    root, summary, shellCached: true, wranglerCached: true,
    wait: () => assert.fail("A friss kiadásnál nem kell várni"),
  });
  assert.match(await readFile(summary, "utf8"), /Cloudflare-eszköz: gyorsítótárból/);
  assert.equal((await readFile(summary, "utf8")).includes("updatedAt"), false);
  const privateRun = {
    root: next, key, bootstrap: false, translation: true,
    legacyFetch: () => { throw new Error("The old public site must not be used"); },
  };
  await assert.rejects(preparePrivatePublication(worker({ ...routes, [historyAsset]: Buffer.from("wrong") }), privateRun), /eltér a közzétételi jegyzéktől/);
  await assert.rejects(preparePrivatePublication(worker({ ...routes, "data/personal-sensor.json": "{}" }), privateRun), /Hiányos közzétett pillanatkép/);
  await assert.rejects(readFile(join(next, ".data-history/personal-sensor.json")), { code: "ENOENT" });
  const requests = [];
  await preparePrivatePublication(worker(routes, { requests }), privateRun);
  assert.equal(requests.some(({ path }) => path === "" || path === probeAsset), false);
  assert.equal(requests.some(({ path, authenticated }) => path === "publication.json" && !authenticated), true);
  assert.equal(await readFile(join(next, ".data-history/personal-sensor.json"), "utf8"), '{"archive":"minta"}');
  assert.match(await readFile(join(next, "public/data/energy-news.json"), "utf8"), /Megőrzött fordítás/);
});

test("the verification waits for the new timestamp of the same commit, then checks the protected data", async (t) => {
  const { root, manifest, oldManifest, routes } = await liveRelease(t);
  const waits = [], requests = [];
  let reads = 0;
  const client = worker({
    ...routes,
    [manifestName]: () => Response.json(++reads <= 2 ? oldManifest : manifest),
  }, { requests });
  await verifyPrivatePublication(client, { root, wait: async (delay) => { waits.push(delay); } });
  assert.deepEqual(waits, [1_000, 2_000]);
  assert.deepEqual(requests.filter(({ path }) => path === manifestName).map(({ authenticated }) => authenticated),
    [false, true, false, true, false, true]);
  const firstDataCheck = requests.findIndex(({ path }) => path === dashboardAsset);
  assert.ok(firstDataCheck > requests.findLastIndex(({ path }) => path === manifestName));
  assert.equal(requests.filter(({ path }) => path === probeAsset).length, 2);
});

test("a persistent version mismatch exhausts the short retry schedule and still fails", async (t) => {
  const { root, oldManifest, routes } = await liveRelease(t);
  const waits = [], requests = [];
  const client = worker({ ...routes, [manifestName]: JSON.stringify(oldManifest) }, { requests });
  await assert.rejects(verifyPrivatePublication(client, { root, wait: async (delay) => { waits.push(delay); } }),
    /többszöri ellenőrzés után sem látható/);
  assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000]);
  assert.equal(requests.filter(({ path, authenticated }) => path === manifestName && authenticated).length, 5);
  assert.equal(requests.some(({ path }) => path === dashboardAsset), false);
});

test("an Access failure during a retry stops verification without another attempt", async (t) => {
  const { root, oldManifest, routes } = await liveRelease(t);
  const waits = [];
  let reads = 0;
  const client = worker({
    ...routes,
    [manifestName]: () => ++reads === 1 ? Response.json(oldManifest) : new Response(null, { status: 403 }),
  });
  await assert.rejects(verifyPrivatePublication(client, { root, wait: async (delay) => { waits.push(delay); } }),
    /szolgáltatási tokenje nem éri el.*HTTP 403/);
  assert.deepEqual(waits, [1_000]);
  assert.equal(reads, 2);
});

test("a malformed release manifest is not retried as a version mismatch", async (t) => {
  const { root, manifest, routes } = await liveRelease(t);
  const client = worker({ ...routes, [manifestName]: JSON.stringify({ ...manifest, publishedAt: null }) });
  await assert.rejects(verifyPrivatePublication(client, { root, wait: () => assert.fail("Hibás jegyzéknél nem szabad várni") }),
    /hiányzik a kiadás azonosítója vagy időpontja/);
});
