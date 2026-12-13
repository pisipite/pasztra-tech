import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export const manifestName = "publication.json";
export const dashboardAsset = "data/dashboard-today.json";
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const schemaVersion = 1;
const downloadConcurrency = 6;
// Map geometry and other code-owned assets do not participate in data restoration.
const runtimePath = /^data\/(dashboard-(today|7d|30d|year|day-\d{4}-\d{2}-\d{2})|govee-history|bulgaria-energy-mix|energy-news|air-quality|personal-sensor|transport-live)\.json$/;

function parseJson(bytes, path) {
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error(`Érvénytelen JSON: ${path}.`); }
}

export function parseManifest(bytes) {
  const manifest = parseJson(bytes, manifestName);
  if (manifest?.schemaVersion !== schemaVersion || !Array.isArray(manifest.files) || manifest.files.length > 10_000) {
    throw new Error("Érvénytelen publikációs jegyzék.");
  }
  const paths = new Set();
  for (const file of manifest.files) {
    if (typeof file?.path !== "string" || !runtimePath.test(file.path) || !/^[a-f0-9]{64}$/.test(file.sha256) || paths.has(file.path)) {
      throw new Error("Érvénytelen adatfájl a publikációs jegyzékben.");
    }
    paths.add(file.path);
  }
  if (!paths.has(dashboardAsset)) throw new Error("Hiányzik az energiaadat a közzétételi jegyzékből.");
  return manifest;
}

async function fetchFile(baseUrl, path, fetcher) {
  const url = new URL(path, baseUrl);
  url.searchParams.set("snapshot", String(Date.now()));
  const response = await fetcher(url, { signal: AbortSignal.timeout(30_000), cache: "no-store", redirect: "manual" });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Előző közzététel nem érhető el (${response.status}, ${path}).`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function downloadPublishedFiles(baseUrl, fetcher, manifest) {
  const { files } = manifest ?? parseManifest(await fetchFile(baseUrl, manifestName, fetcher));
  const result = Array(files.length);
  let next = 0, failure;
  // Keep the six-request limit without making fast files wait for an entire group.
  await Promise.all(Array.from({ length: Math.min(downloadConcurrency, files.length) }, async () => {
    while (!failure && next < files.length) {
      const index = next++;
      const { path, sha256 } = files[index];
      try {
        const bytes = await fetchFile(baseUrl, path, fetcher);
        if (digest(bytes) !== sha256) throw new Error(`Hiányos közzétett pillanatkép: ${path}`);
        parseJson(bytes, path);
        result[index] = { path, bytes };
      } catch (error) {
        failure ??= error;
      }
    }
  }));
  if (failure) throw failure;
  return result;
}

export async function writePublicationData(directory, files) {
  await mkdir(resolve(directory, "data"), { recursive: true });
  for (const { path, bytes } of files) await writeFile(resolve(directory, path), bytes);
}

export async function configurePublication(publicDir, translation) {
  const dashboard = parseJson(await readFile(resolve(publicDir, dashboardAsset)), dashboardAsset);
  if (!dashboard?.source || dashboard.source === "demo") throw new Error("A közzétételhez nincs visszaállítható élő energiaadat.");
  if (translation) {
    try { await access(resolve(publicDir, "data/energy-news.json")); }
    catch { throw new Error("A fordításhoz nincs visszaállítható hírfolyam; előbb adatfrissítés szükséges."); }
  }
  await writeFile(resolve(publicDir, "config.js"), 'window.SOLAR_HOME_CONFIG = { mode: "live", endpoint: "./data/dashboard-{range}.json", refreshSeconds: 300 };\n');
}

export async function assemblePublication({ root, commit, historyFile, now = new Date() }) {
  if (!commit) throw new Error("Hiányzó build-azonosító.");
  const dist = resolve(root, "dist");
  const source = resolve(root, "public");
  await access(resolve(dist, "index.html"));
  const files = [];
  for (const entry of await readdir(resolve(source, "data"), { withFileTypes: true })) {
    const path = `data/${entry.name}`;
    if (!entry.isFile() || !runtimePath.test(path)) continue;
    const bytes = await readFile(resolve(source, path));
    parseJson(bytes, path);
    files.push({ path, bytes });
  }
  const manifest = {
    schemaVersion, buildCommit: commit, publishedAt: now.toISOString(),
    files: files.map(({ path, bytes }) => ({ path, sha256: digest(bytes) })),
    // Keep the existing history checksum field so old releases can still be restored.
    shellFiles: [historyFile],
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  parseManifest(manifestBytes);
  await writePublicationData(dist, files);
  await copyFile(resolve(source, "config.js"), resolve(dist, "config.js"));
  await writeFile(resolve(dist, manifestName), manifestBytes);
  console.log(`Kész publikáció: ${files.length} adatfájl; weboldal-verzió: ${commit.slice(0, 8)}.`);
  return manifest;
}
