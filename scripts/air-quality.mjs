import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { AIR_QUALITY_SOURCE } from "./data-sources/air-quality-sources.mjs";
import { decodeRilaSnapshot, nearestRilaTown, validRilaValue } from "../shared/rila.mjs";

const dayMs = 86_400_000;
const sampleMs = AIR_QUALITY_SOURCE.samplingIntervalMinutes * 60_000;

function numeric(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function measurementTimestamp(value) {
  // The public API and daily CSV use UTC without a suffix. Never let the
  // runner's local timezone reinterpret those measurements.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/i.test(value)) return null;
  const normalized = value.replace(" ", "T");
  const timestamp = new Date(/[Zz]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null;
}

function inRegion(latitude, longitude) {
  const { south, north, west, east } = AIR_QUALITY_SOURCE.bounds;
  return latitude !== null && longitude !== null
    && latitude >= south && latitude <= north && longitude >= west && longitude <= east;
}

function stationMetadata(id, latitude, longitude, sensorType = "", locationId) {
  if (!/^\d+$/.test(String(id)) || !inRegion(latitude, longitude)) return null;
  const town = nearestRilaTown(latitude, longitude);
  return {
    id: String(id),
    name: `${town.name} környéke · #${id}`,
    townId: town.id,
    latitude,
    longitude,
    ...(/^\d+$/.test(String(locationId)) ? { locationId: String(locationId) } : {}),
    sensorType: String(sensorType),
    sourceUrl: AIR_QUALITY_SOURCE.website,
  };
}

const fields = { pm10: "P1", pm25: "P2", temperature: "temperature", humidity: "humidity", pressure: "pressure" };
const keys = Object.keys(fields);

function measurement(time, read, pressureUnit) {
  const timestamp = measurementTimestamp(time);
  if (!timestamp) return null;
  const point = { timestamp };
  for (const key of keys) {
    const raw = numeric(read(key));
    // Both Sensor.Community feeds use Pa. Restored snapshots already contain hPa.
    const value = key === "pressure" && pressureUnit === "Pa" && raw !== null ? Number((raw / 100).toFixed(4)) : raw;
    if (validRilaValue(key, value)) point[key] = value;
  }
  if (point.pm10 != null || point.pm25 != null) {
    // Preserve the original particle-only JSON shape for existing snapshots.
    point.pm10 ??= null;
    point.pm25 ??= null;
  }
  return keys.some((key) => point[key] != null) ? point : null;
}

export function parseAirQualityApi(rows) {
  if (!Array.isArray(rows)) throw new Error("Sensor.Community: érvénytelen API-válasz");
  return rows.flatMap((row) => {
    const location = row?.location;
    if (!location || numeric(location.indoor) !== 0 || (location.country && location.country !== "BG")) return [];
    const station = stationMetadata(row.sensor?.id, numeric(location.latitude), numeric(location.longitude), row.sensor?.sensor_type?.name, location.id);
    if (!station) return [];
    const values = new Map((Array.isArray(row.sensordatavalues) ? row.sensordatavalues : []).map((value) => [value?.value_type, value?.value]));
    const point = measurement(row.timestamp, (key) => values.get(fields[key]), "Pa");
    return point ? [{ ...station, points: [point] }] : [];
  });
}

export function parseAirQualityArchive(csv, expectedStation) {
  const lines = String(csv).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const columns = lines.shift()?.split(";") ?? [];
  if (!["sensor_id", "lat", "lon", "timestamp"].every((key) => columns.includes(key))
    || !Object.values(fields).some((field) => columns.includes(field))) throw new Error("Sensor.Community: érvénytelen archív CSV");
  const index = Object.fromEntries(columns.map((column, position) => [column, position]));
  const points = [];
  for (const line of lines) {
    const values = line.split(";");
    if (values[index.sensor_id] !== String(expectedStation.id)) continue;
    const latitude = numeric(values[index.lat]);
    const longitude = numeric(values[index.lon]);
    // The local SDS011 is pinned by station ID and type, without storing home coordinates.
    if (expectedStation.sensorType && columns.includes("sensor_type")
      && values[index.sensor_type]?.toLowerCase() !== expectedStation.sensorType.toLowerCase()) continue;
    if (!inRegion(latitude, longitude) || (expectedStation.latitude != null && moved(expectedStation, latitude, longitude))) continue;
    const point = measurement(values[index.timestamp], (key) => values[index[fields[key]]], "Pa");
    if (point) points.push(point);
  }
  return { ...expectedStation, points };
}

function moved(station, latitude, longitude) {
  return Math.abs(latitude - station.latitude) > 0.01 || Math.abs(longitude - station.longitude) > 0.01;
}

// Never give a retained reading a newer timestamp if only its companion
// metric was present in the later report. The normal case is one row per slot.
function recordSample(samples, bucket, point) {
  const existing = samples.get(bucket);
  if (!existing) { samples.set(bucket, [point]); return; }
  const retained = [];
  for (const row of existing) {
    for (const key of keys) {
      if (row[key] == null) continue;
      if (row.timestamp === point.timestamp) point[key] ??= row[key];
      else if (point[key] != null) {
        if (row.timestamp < point.timestamp) delete row[key];
        else delete point[key];
      }
    }
    if (row.timestamp !== point.timestamp && keys.some((key) => row[key] != null)) retained.push(row);
  }
  if (keys.some((key) => point[key] != null)) retained.push(point);
  samples.set(bucket, retained);
}

export function mergeAirQualityStations(collections, now = new Date()) {
  const lastTime = new Date(now).getTime();
  const firstTime = lastTime - AIR_QUALITY_SOURCE.retentionDays * dayMs;
  const stations = new Map();
  for (const collection of collections) {
    for (const item of Array.isArray(collection) ? collection : []) {
      const metadata = stationMetadata(item?.id, numeric(item?.latitude), numeric(item?.longitude), item?.sensorType, item?.locationId);
      if (!metadata) continue;
      const previous = stations.get(metadata.id);
      const samples = previous && !moved(previous, metadata.latitude, metadata.longitude) ? previous.samples : new Map();
      for (const raw of Array.isArray(item.points) ? item.points : []) {
        const point = measurement(raw?.timestamp, (key) => raw[key], "hPa");
        if (!point) continue;
        const time = Date.parse(point.timestamp);
        if (time < firstTime || time > lastTime) continue;
        recordSample(samples, Math.floor(time / sampleMs), point);
      }
      if (samples.size) stations.set(metadata.id, { ...metadata, samples });
    }
  }
  return [...stations.values()].filter((station) => station.samples.size).map(({ samples, ...station }) => ({
    ...station,
    points: [...samples.values()].flat().sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
  })).sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

async function request(fetchImpl, url, timeoutMs, format = "json") {
  const response = await fetchImpl(url, {
    headers: { Accept: format === "json" ? "application/json" : "text/csv", "User-Agent": "pasztra-tech/1.0 (+https://github.com/pisipite/pasztra-tech)" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Sensor.Community HTTP ${response.status}`);
  return format === "json" ? response.json() : response.text();
}

export function serializeAirQuality(result) {
  const { stations, ...metadata } = result;
  const rows = JSON.stringify(stations);
  if (rows.length < 4 * 1024 * 1024) return JSON.stringify(result);
  return JSON.stringify({ ...metadata, stationsGzip: gzipSync(rows).toString("base64") });
}

async function readHistory(historyFile, historyUrl, fetchImpl, timeoutMs) {
  try {
    const stored = await decodeRilaSnapshot(JSON.parse(await readFile(historyFile, "utf8")));
    if (Array.isArray(stored?.stations)) return stored;
  } catch { /* Recover from the previous published Pages deployment. */ }
  if (historyUrl) {
    try {
      const stored = await decodeRilaSnapshot(await request(fetchImpl, historyUrl, timeoutMs));
      if (Array.isArray(stored?.stations)) return stored;
    } catch { /* The API can still provide current measurements. */ }
  }
  return { stations: [], collection: { archiveChecks: {} } };
}

function archiveTasks(stations, archiveChecks, now, initialDays) {
  const tasks = [];
  const midnight = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  for (let offset = 1; offset <= initialDays; offset += 1) {
    const day = new Date(midnight - offset * dayMs).toISOString().slice(0, 10);
    for (const station of stations) {
      if (!AIR_QUALITY_SOURCE.archiveTypes.includes(station.sensorType.toLowerCase())) continue;
      if (now.getTime() - Date.parse(station.points.at(-1).timestamp) > initialDays * dayMs) continue;
      const key = `${station.id}/${day}`;
      const previous = archiveChecks[key];
      // Revisit old climate CSVs once, within the normal bounded backfill,
      // because the previous importer discarded station pressure.
      const needsPressure = /^bm[ep]/i.test(station.sensorType) && !previous?.pressureChecked;
      if (previous?.status === "ok" && !needsPressure) continue;
      // Daily exports arrive around 08:00 UTC. Missing/failed days retry later,
      // without requesting every missing file at each scheduled collection.
      if (previous?.checkedAt && now.getTime() - Date.parse(previous.checkedAt) < 6 * 60 * 60_000) continue;
      tasks.push({ key, day, station });
    }
  }
  return tasks;
}

/**
 * Collect real outdoor observations with bounded, resumable archive backfill.
 * Returns {source, checkedAt, updatedAt, sourceName, sourceUrl, status, error,
 * stations:[{id,name,latitude,longitude,points:[{timestamp,pm10?,pm25?,temperature?,humidity?,pressure?}]}], ...}.
 * updatedAt is the last observation (null if none), never the collection time.
 * Optional paths/fetchImpl/limits allow isolated tests and first-time seeding.
 */
export async function fetchAirQuality(now = new Date(), options = {}) {
  now = new Date(now);
  if (!Number.isFinite(now.getTime())) throw new Error("Érvénytelen adatgyűjtési időpont");
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const archiveBudgetMs = options.archiveBudgetMs ?? 45_000;
  const initialDays = Math.min(AIR_QUALITY_SOURCE.initialArchiveDays, Math.max(0, options.archiveDays ?? AIR_QUALITY_SOURCE.initialArchiveDays));
  const historyFile = options.historyFile ?? resolve(".data-history/air-quality.json");
  const outputFile = options.outputFile === null ? null : options.outputFile ?? resolve("public/data/air-quality.json");
  let history = await readHistory(historyFile, options.historyUrl ?? process.env.AIR_QUALITY_HISTORY_URL, fetchImpl, timeoutMs);
  // The checked-in initial public snapshot is a last resort on first deploy.
  // Prefer restored cache/published history, so a seed cannot truncate history.
  if (!history.stations.length) history = await readHistory(outputFile ?? "public/data/air-quality.json", undefined, fetchImpl, timeoutMs);
  let current = [];
  let error = null;
  try {
    current = parseAirQualityApi(await request(fetchImpl, AIR_QUALITY_SOURCE.apiUrl, timeoutMs));
    if (!current.length) error = "A forrás jelenleg nem ad használható kültéri mérést a környékről.";
  } catch (failure) {
    error = failure instanceof Error ? failure.message : "A mérési forrás nem érhető el.";
  }
  const knownStations = mergeAirQualityStations([history.stations, current], now);
  const retentionDate = new Date(now.getTime() - AIR_QUALITY_SOURCE.retentionDays * dayMs).toISOString().slice(0, 10);
  const archiveChecks = Object.fromEntries(Object.entries(history.collection?.archiveChecks ?? {}).filter(([key, value]) => key.split("/")[1] >= retentionDate && value && typeof value === "object"));
  // Fill the default view early, but never let repeated failures starve
  // untried files or issue a week's worth of requests on the first run.
  const tasks = archiveTasks(knownStations, archiveChecks, now, initialDays)
    .sort((a, b) => Number(!!archiveChecks[a.key]) - Number(!!archiveChecks[b.key])
      || b.day.localeCompare(a.day) || Number(b.station.townId === "pastra") - Number(a.station.townId === "pastra"))
    .slice(0, 24);
  const archived = [];
  const deadline = Date.now() + archiveBudgetMs;
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, async () => {
    while (cursor < tasks.length && Date.now() < deadline) {
      const { key, day, station } = tasks[cursor++];
      const url = `${AIR_QUALITY_SOURCE.archiveUrl}${day}/${day}_${station.sensorType.toLowerCase()}_sensor_${station.id}.csv`;
      try {
        const csv = await request(fetchImpl, url, Math.max(1, Math.min(timeoutMs, deadline - Date.now())), "csv");
        const parsed = parseAirQualityArchive(csv, station);
        archived.push(parsed);
        archiveChecks[key] = { checkedAt: now.toISOString(), status: parsed.points.length ? "ok" : "empty", pressureChecked: true };
      } catch {
        archiveChecks[key] = { checkedAt: now.toISOString(), status: "failed" };
      }
    }
  }));
  const stations = archived.length ? mergeAirQualityStations([knownStations, archived, current], now) : knownStations;
  const firstTimes = stations.map((station) => station.points[0].timestamp).sort();
  const lastTimes = stations.map((station) => station.points.at(-1).timestamp).sort();
  const updatedAt = lastTimes.at(-1) ?? null;
  const fresh = updatedAt && now.getTime() - Date.parse(updatedAt) <= 60 * 60_000;
  const result = {
    source: "measured",
    checkedAt: now.toISOString(),
    updatedAt,
    sourceName: AIR_QUALITY_SOURCE.name,
    sourceUrl: AIR_QUALITY_SOURCE.website,
    archiveUrl: AIR_QUALITY_SOURCE.archiveUrl,
    status: !stations.length ? "unavailable" : error || !fresh ? "stale" : "ok",
    error,
    units: { pm25: "µg/m³", pm10: "µg/m³", temperature: "°C", humidity: "%", pressure: "hPa" },
    samplingIntervalMinutes: AIR_QUALITY_SOURCE.samplingIntervalMinutes,
    stations,
    coverage: {
      firstMeasurementAt: firstTimes[0] ?? null,
      lastMeasurementAt: updatedAt,
      stationCount: stations.length,
      sampleCount: stations.reduce((sum, station) => sum + station.points.length, 0),
      archiveDays: [...new Set(Object.entries(archiveChecks).filter(([, value]) => value.status === "ok").map(([key]) => key.split("/")[1]))].length,
    },
    collection: { archiveChecks },
  };
  const serialized = `${serializeAirQuality(result)}\n`;
  await Promise.all([historyFile, outputFile].map(async (file) => {
    if (!file) return;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, serialized, "utf8");
  }));
  return result;
}
