import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { assemblePublication, configurePublication, dashboardAsset, digest, downloadPublishedFiles, parseManifest, writePublicationData } from "../scripts/publication-data.mjs";

const baseUrl = "https://example.test/old-site/";
const dashboard = '{"source":"live","updatedAt":"2026-12-13T10:00:00Z"}';
const manifestBytes = (files) => Buffer.from(JSON.stringify({ schemaVersion: 1, files }));
const file = (path, content) => ({ path, sha256: digest(content) });

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "pasztra-publication-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function put(root, path, value) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, value);
}

test("the manifest accepts only known data paths, and requires the dashboard", () => {
  const current = file(dashboardAsset, dashboard);
  for (const path of ["../public.json", "data/transport-oblasts.geojson", "data/%2e%2e/dashboard-today.json", "data/dashboard-today.json\n"]) {
    assert.throws(() => parseManifest(manifestBytes([current, file(path, "{}")])), /Érvénytelen adatfájl/);
  }
  assert.throws(() => parseManifest(manifestBytes([current, current])), /Érvénytelen adatfájl/);
  assert.throws(() => parseManifest(manifestBytes([file("data/personal-sensor.json", "{}")])), /Hiányzik az energiaadat/);
});

test("the restore starts the next download without waiting for the slowest of the previous six", { timeout: 5000 }, async () => {
  const paths = [dashboardAsset, ...Array.from({ length: 10 }, (_, index) => `data/dashboard-day-2026-12-${String(index + 1).padStart(2, "0")}.json`)];
  const manifest = parseManifest(manifestBytes(paths.map((path) => file(path, dashboard))));
  const first = Promise.withResolvers();
  const seventh = Promise.withResolvers();
  let active = 0, peak = 0;
  const downloaded = downloadPublishedFiles(baseUrl, async (url, options) => {
    assert.equal(options.redirect, "manual");
    const path = new URL(url).pathname.replace("/old-site/", "");
    peak = Math.max(peak, ++active);
    if (path === dashboardAsset) await first.promise;
    else await Promise.resolve();
    if (path === paths[6]) seventh.resolve();
    active -= 1;
    return new Response(dashboard);
  }, manifest);
  try {
    await seventh.promise;
  } finally {
    first.resolve();
  }
  assert.equal(peak, 6);
  assert.deepEqual((await downloaded).map(({ path }) => path), paths);
});

test("a missing legacy manifest or damaged data cannot become a replacement snapshot", async () => {
  await assert.rejects(downloadPublishedFiles(baseUrl, async () => new Response(null, { status: 404 })), /404, publication\.json/);
  const entries = [file(dashboardAsset, dashboard), file("data/energy-news.json", '{"items":[]}')];
  await assert.rejects(downloadPublishedFiles(baseUrl, async (url) => new URL(url).pathname.endsWith("publication.json")
    ? new Response(manifestBytes(entries))
    : new Response(dashboard)), /Hiányos közzétett pillanatkép: data\/energy-news\.json/);
});

test("assemble publishes data, not code-owned map files or a full shell checksum list", async (t) => {
  const root = await workspace(t), publicDir = join(root, "public");
  await writePublicationData(publicDir, [{ path: dashboardAsset, bytes: Buffer.from(dashboard) }]);
  await put(root, "public/data/transport-oblasts.geojson", "new map");
  await put(root, "dist/data/transport-oblasts.geojson", "built map");
  await put(root, "dist/index.html", "<p>site</p>");
  await assert.rejects(configurePublication(publicDir, true), /nincs visszaállítható hírfolyam/);
  await configurePublication(publicDir, false);
  const historyFile = file("private-history.bin", "sample archive");
  const manifest = await assemblePublication({ root, commit: "abc123", historyFile });
  assert.deepEqual(manifest.files, [file(dashboardAsset, dashboard)]);
  assert.deepEqual(manifest.shellFiles, [historyFile]);
  assert.equal(await readFile(join(root, "dist", dashboardAsset), "utf8"), dashboard);
  assert.equal(await readFile(join(root, "dist", "data/transport-oblasts.geojson"), "utf8"), "built map");
  assert.match(await readFile(join(root, "dist", "config.js"), "utf8"), /mode: "live"/);
});

test("workflow caches code and tools before live data and tests only on fresh builds", async () => {
  const require = createRequire(import.meta.resolve("eslint"));
  const { load } = require("js-yaml");
  const workflow = load(await readFile(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8"));
  const steps = workflow.jobs.build.steps;
  const findRun = (text) => steps.find((step) => step.run?.includes(text));
  const before = (earlier, later) => assert.ok(steps.indexOf(earlier) < steps.indexOf(later));
  const prepare = findRun("cloudflare-publication.mjs prepare");
  const toolCache = steps.find((step) => step.id === "wrangler");
  const toolInstall = findRun("npm install --prefix");
  const toolSave = steps.find((step) => step.uses === "actions/cache/save@v4" && step.with.path.endsWith("/node_modules"));
  const shellCache = steps.find((step) => step.uses === "actions/cache/save@v4" && step.with.path === "dist");
  assert.equal(toolInstall.if, "steps.wrangler.outputs.cache-hit != 'true'");
  assert.equal(toolCache.with.path, toolSave.with.path);
  assert.match(toolCache.with.key, /env\.WRANGLER_VERSION/);
  before(toolInstall, toolSave);
  before(toolSave, prepare);
  assert.match(findRun("npm run build").run, /^npm test\nnpm run build/m);
  assert.equal(findRun("npm test").if, "steps.shell.outputs.cache-hit != 'true'");
  before(findRun("npm run build"), shellCache);
  before(shellCache, prepare);
  assert.equal(findRun("scripts/fetch-live-data.sh").if, "inputs.translate_news_url == ''");
  assert.equal(findRun("scripts/transport-collect.mjs").if, "inputs.translate_news_url == ''");
  assert.equal(findRun("scripts/translate-news.mjs").if, "inputs.translate_news_url != ''");
  const history = steps.find((step) => step.with?.path === ".data-history");
  assert.equal(history.uses, "actions/cache/restore@v4");
  assert.equal(history.if, "steps.target.outputs.bootstrap == 'true'");
  assert.equal(steps.some((step) => /upload.*artifact|configure-pages/.test(step.uses ?? "")), false);
  assert.equal(steps.some((step) => /npm exec|\.github\.io|pages-deploy\.mjs/.test(step.run ?? "")), false);
  const deployments = steps.filter((step) => step.run?.includes("wrangler\" deploy"));
  assert.equal(deployments.length, 2);
  assert.equal(deployments[0].if, "steps.target.outputs.probe_required == 'true'");
  assert.match(deployments[0].run, /--assets \.\/\.cloudflare-probe/);
  before(deployments[0], prepare);
  before(findRun("cloudflare-publication.mjs assemble"), deployments[1]);
  before(deployments[1], findRun("cloudflare-publication.mjs verify"));
  assert.equal(workflow.on.schedule[0].cron, "17,37,57 * * * *");
  assert.deepEqual(workflow.permissions, { contents: "read" });
});
