import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { assemblePublication, configurePublication, dashboardAsset, digest, downloadPublishedFiles, manifestName, parseManifest, writePublicationData } from "./publication-data.mjs";
import { historyAsset, historyKey, maxHistoryAssetBytes, restoreHistory, sealHistory } from "./private-history.mjs";

const probeAsset = "data/pasztra-access-check.json";
const probeDirectory = ".cloudflare-probe";
const userAgent = "Pasztra-Publication/1.0";
const releaseRetryDelaysMs = [1_000, 2_000, 4_000, 8_000];
const dnsLabel = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const workerHost = new RegExp(`^(${dnsLabel})\\.(${dnsLabel})\\.workers\\.dev$`);

export function workerTarget(raw) {
  let url;
  try { url = new URL(raw?.trim()); } catch { /* Missing or malformed variable. */ }
  const match = url && workerHost.exec(url.hostname);
  if (!match || url.protocol !== "https:" || url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("A CLOUDFLARE_WORKER_URL a Worker pontos, https://név.fiók.workers.dev formájú címe legyen.");
  }
  const [, name, accountSubdomain] = match;
  return { url, name, accountSubdomain };
}

function freshRequest(options = {}) {
  return { ...options, redirect: "manual", cache: "no-store", signal: options.signal ?? AbortSignal.timeout(30_000) };
}

export function accessClient(target, { clientId, clientSecret, fetcher = fetch }) {
  if (!clientId?.trim() || !clientSecret?.trim()) throw new Error("Hiányzik a CF_ACCESS_CLIENT_ID vagy a CF_ACCESS_CLIENT_SECRET.");
  const request = (path, options, authenticate) => {
    const url = new URL(path, target.url);
    if (url.origin !== target.url.origin) throw new Error("A Cloudflare Access token másik címre nem küldhető.");
    if (!url.searchParams.has("snapshot")) url.searchParams.set("snapshot", String(Date.now()));
    const headers = { "User-Agent": userAgent, Accept: "text/html, application/json;q=0.9, */*;q=0.8" };
    if (authenticate) {
      headers["CF-Access-Client-Id"] = clientId.trim();
      headers["CF-Access-Client-Secret"] = clientSecret.trim();
    }
    return fetcher(url, { ...freshRequest(options), headers });
  };
  return {
    target,
    anonymous: (path) => request(path, {}, false),
    authenticated: (path, options) => request(path, options, true),
  };
}

export async function verifyWorkerAccount(target, { accountId, apiToken, fetcher = fetch }) {
  if (!/^[a-f0-9]{32}$/i.test(accountId ?? "") || !apiToken?.trim()) {
    throw new Error("Hiányzó vagy hibás CLOUDFLARE_ACCOUNT_ID, illetve CLOUDFLARE_API_TOKEN.");
  }
  // Verify the domain before sending Access credentials or uploading to a Worker.
  const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/subdomain`, {
    ...freshRequest(),
    headers: { Authorization: `Bearer ${apiToken.trim()}`, "User-Agent": userAgent },
  });
  if (!response.ok) throw new Error(`A Workers-fiók nem ellenőrizhető (HTTP ${response.status}).`);
  const info = await response.json();
  if (!info.success || info.result?.subdomain !== target.accountSubdomain) {
    throw new Error("A workers.dev cím eltér a megadott Cloudflare-fiók aldomainjétől.");
  }
}

function isAccessLogin(response, target) {
  if (![301, 302, 303, 307, 308].includes(response.status)) return false;
  const location = response.headers.get("location");
  if (!location) return false;
  try {
    const url = new URL(location, target.url);
    return url.protocol === "https:" && (url.origin === target.url.origin || url.hostname.endsWith(".cloudflareaccess.com"))
      && (url.pathname === "/cdn-cgi/access/login" || url.pathname.startsWith("/cdn-cgi/access/login/"));
  } catch { return false; }
}

async function protectedResponse(client, path, { allowMissing = false } = {}) {
  const anonymous = await client.anonymous(path);
  await anonymous.body?.cancel();
  if (!isAccessLogin(anonymous, client.target)) {
    throw new Error(`A Cloudflare Access nem kért belépést ezen az útvonalon (${path}, HTTP ${anonymous.status}). Ellenőrizd az All traffic beállítást.`);
  }
  const authorized = await client.authenticated(path);
  if (!authorized.ok && !(allowMissing && authorized.status === 404)) {
    await authorized.body?.cancel();
    throw new Error(`A GitHub szolgáltatási tokenje nem éri el ezt az útvonalat (${path}, HTTP ${authorized.status}). Ellenőrizd a Service Auth szabályt.`);
  }
  return authorized;
}

const isHelloWorld = (value) => /^Hello,? world[!.]?$/i.test(value.trim());
const probe = (stage) => ({ application: "pasztra-tech", stage });

export async function inspectWorker(client) {
  const [landing, marker] = await Promise.all([
    protectedResponse(client, "/"),
    protectedResponse(client, probeAsset, { allowMissing: true }),
  ]);
  const markerText = await marker.text();
  if ((marker.status === 404 || isHelloWorld(markerText)) && isHelloWorld(await landing.text())) return { stage: "placeholder" };
  await landing.body?.cancel().catch(() => undefined);
  let parsed;
  try { parsed = JSON.parse(markerText); } catch { /* Not a recognized Pasztra deployment. */ }
  if (parsed?.application === "pasztra-tech" && parsed.stage === "probe") return { stage: "probe" };
  if (parsed?.application !== "pasztra-tech" || parsed.stage !== "live") throw new Error("A cél nem Pasztra-közzététel vagy Hello World próba-Worker.");
  return { stage: "live" };
}

function parseReleaseManifest(bytes) {
  const manifest = parseManifest(bytes);
  if (typeof manifest.buildCommit !== "string" || !manifest.buildCommit
    || typeof manifest.publishedAt !== "string" || !Number.isFinite(Date.parse(manifest.publishedAt))) {
    throw new Error("A közzétételi jegyzékből hiányzik a kiadás azonosítója vagy időpontja.");
  }
  return manifest;
}

async function readWorkerManifest(client) {
  const response = await protectedResponse(client, manifestName);
  return parseReleaseManifest(Buffer.from(await response.arrayBuffer()));
}

async function downloadHistory(client, manifest) {
  const expected = Array.isArray(manifest.shellFiles)
    ? manifest.shellFiles.find((file) => file?.path === historyAsset)?.sha256 : undefined;
  const archived = await protectedResponse(client, historyAsset);
  if (Number(archived.headers.get("content-length")) > maxHistoryAssetBytes) {
    await archived.body?.cancel();
    throw new Error("Túl nagy a védett mérési csomag.");
  }
  const bytes = Buffer.from(await archived.arrayBuffer());
  if (!expected || digest(bytes) !== expected) throw new Error("A védett mérési csomag hiányzik vagy eltér a közzétételi jegyzéktől.");
  return bytes;
}

async function writeProbe(directory, stage) {
  const file = resolve(directory, probeAsset);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(probe(stage))}\n`);
}

export async function checkTarget(client, { root = process.cwd(), output, accountId, apiToken, fetcher } = {}) {
  await verifyWorkerAccount(client.target, { accountId, apiToken, fetcher });
  const { stage } = await inspectWorker(client);
  if (stage === "placeholder") {
    const directory = resolve(root, probeDirectory);
    await writeProbe(directory, "probe");
    await writeFile(resolve(directory, "index.html"), "<!doctype html><meta charset=utf-8><title>Pasztra próba</title><p>Belépési próbaoldal. Nem tartalmaz mérési adatot.</p>");
  }
  if (output) await appendFile(output, `worker_name=${client.target.name}\nbootstrap=${stage !== "live"}\nprobe_required=${stage === "placeholder"}\n`);
  console.log(`Cloudflare Access ellenőrizve · ${stage}.`);
}

function legacyPagesUrl(repository) {
  const match = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9_][a-z0-9_.-]*)$/i.exec(repository ?? "");
  if (!match) throw new Error("A régi GitHub Pages címe nem állapítható meg.");
  return `https://${match[1]}.github.io/${match[2]}/`;
}

export async function preparePrivatePublication(client, {
  root = process.cwd(), key, bootstrap, repository, translation = false, legacyFetch = fetch,
} = {}) {
  // The target step already checked the live front page and static probe.
  // A first migration must repeat that check after installing the static probe.
  const { stage } = bootstrap ? await inspectWorker(client) : { stage: "live" };
  const publicDir = resolve(root, "public");
  let files;
  if (stage === "probe") {
    // One-time import only. Never pass Cloudflare headers to the old public site.
    files = await downloadPublishedFiles(legacyPagesUrl(repository), legacyFetch);
  } else if (stage === "live") {
    const manifest = await readWorkerManifest(client);
    const [archive, downloaded] = await Promise.all([
      downloadHistory(client, manifest),
      downloadPublishedFiles(client.target.url, client.authenticated, manifest),
    ]);
    await restoreHistory(resolve(root, ".data-history"), archive, key);
    files = downloaded;
  } else {
    throw new Error("A statikus JSON belépési próbája még nem sikerült; mérési adat nem kerül feltöltésre.");
  }
  await writePublicationData(publicDir, files);
  await configurePublication(publicDir, translation);
  console.log(`${stage === "live" ? "Védett" : "Átvett"} mérési előzmények: ${files.length} adatfájl.`);
}

export async function assemblePrivatePublication({ root = process.cwd(), commit, key } = {}) {
  const dist = resolve(root, "dist");
  const history = await sealHistory(resolve(root, ".data-history"), key);
  await writeFile(resolve(dist, historyAsset), history);
  await writeProbe(dist, "live");
  return assemblePublication({ root, commit, historyFile: { path: historyAsset, sha256: digest(history) } });
}

export async function verifyPrivatePublication(client, { root = process.cwd(), summary, shellCached, wranglerCached, wait = sleep } = {}) {
  const localManifest = parseReleaseManifest(await readFile(resolve(root, "dist", manifestName)));
  const [{ stage }, initialManifest] = await Promise.all([inspectWorker(client), readWorkerManifest(client)]);
  if (stage !== "live") throw new Error("A védett címen nem az éles Pasztra-oldal látható.");

  let manifest = initialManifest;
  const releaseMatches = () => manifest.publishedAt === localManifest.publishedAt && manifest.buildCommit === localManifest.buildCommit;
  for (const delay of releaseRetryDelaysMs) {
    if (releaseMatches()) break;
    console.log(`A védett címen még másik kiadás látszik; újraellenőrzés ${delay / 1000} másodperc múlva.`);
    await wait(delay);
    // Retry only a valid but different manifest, never a failed Access check or deploy.
    manifest = await readWorkerManifest(client);
  }
  if (!releaseMatches()) throw new Error("Az új közzététel jegyzéke többszöri ellenőrzés után sem látható a védett címen.");

  const data = manifest.files.filter(({ path }) => [dashboardAsset, "data/personal-sensor.json"].includes(path));
  await Promise.all([historyAsset, ...data.map((file) => file.path)].map(async (path) => {
    const result = await protectedResponse(client, path);
    await result.body?.cancel();
  }));
  if (summary) await appendFile(summary, [
    "### Pasztra – közzététel ellenőrizve",
    "",
    `- Weboldal: ${shellCached ? "gyorsítótárból" : "új build"}`,
    `- Cloudflare-eszköz: ${wranglerCached ? "gyorsítótárból" : "telepítve"}`,
    `- Adatfájlok a jegyzékben: ${manifest.files.length}`,
    "- A főoldal és az ellenőrzött adatlinkek belépés nélkül zárva vannak.",
    "",
  ].join("\n"));
  console.log("Az új oldal, az adat-JSON-ok és az előzménycsomag csak hitelesítéssel érhetők el.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const command = process.argv[2];
  if (command === "assemble") {
    await assemblePrivatePublication({ commit: process.env.GITHUB_SHA, key: historyKey() });
  } else {
    const target = workerTarget(process.env.CLOUDFLARE_WORKER_URL);
    const client = accessClient(target, { clientId: process.env.CF_ACCESS_CLIENT_ID, clientSecret: process.env.CF_ACCESS_CLIENT_SECRET });
    if (command === "check") {
      historyKey();
      await checkTarget(client, {
        accountId: process.env.CLOUDFLARE_ACCOUNT_ID, apiToken: process.env.CLOUDFLARE_API_TOKEN, output: process.env.GITHUB_OUTPUT,
      });
    } else if (command === "prepare") {
      await preparePrivatePublication(client, {
        key: historyKey(), bootstrap: process.env.CLOUDFLARE_BOOTSTRAP === "true",
        repository: process.env.GITHUB_REPOSITORY, translation: Boolean(process.env.NEWS_TRANSLATION_URL),
      });
    } else if (command === "verify") await verifyPrivatePublication(client, {
      summary: process.env.GITHUB_STEP_SUMMARY,
      shellCached: process.env.SHELL_CACHE_HIT === "true",
      wranglerCached: process.env.WRANGLER_CACHE_HIT === "true",
    });
    else throw new Error("Használat: node scripts/cloudflare-publication.mjs check|prepare|assemble|verify");
  }
}
