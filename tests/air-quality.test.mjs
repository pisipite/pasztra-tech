import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fetchAirQuality, measurementTimestamp, mergeAirQualityStations, parseAirQualityApi, parseAirQualityArchive, serializeAirQuality } from "../scripts/air-quality.mjs";
import { decodeRilaSnapshot } from "../shared/rila.mjs";

const now = new Date("2026-10-02T12:00:00Z");
const raw = (overrides = {}) => ({
  timestamp: "2026-10-02 11:59:01",
  location: { latitude: "42.266", longitude: "23.110", indoor: 0, country: "BG" },
  sensor: { id: 43449, sensor_type: { name: "SDS011" } },
  sensordatavalues: [{ value_type: "P1", value: "3.28" }, { value_type: "P2", value: "2.60" }],
  ...overrides,
});
const station = parseAirQualityApi([raw()])[0];

test("small and compressed histories both preserve readings and metadata", async () => {
  const small = { checkedAt: now.toISOString(), stations: [station] };
  assert.deepEqual(await decodeRilaSnapshot(JSON.parse(serializeAirQuality(small))), small);
  const large = { ...small, stations: [{ ...station, points: Array(70_000).fill(station.points[0]) }] };
  const compressed = JSON.parse(serializeAirQuality(large));
  assert.equal(compressed.checkedAt, small.checkedAt);
  assert.equal(typeof compressed.stationsGzip, "string");
  const restored = await decodeRilaSnapshot(compressed);
  assert.equal(restored.stations[0].points.length, 70_000);
  assert.deepEqual(restored.stations[0].points.at(-1), station.points[0]);
});

const csv = "sensor_id;sensor_type;location;lat;lon;timestamp;P1;durP1;ratioP1;P2;durP2;ratioP2\n43449;SDS011;29041;42.266;23.110;2026-10-01T00:01:31;3.28;;;2.60;;\n";

async function isolatedOptions(t, extra = {}) {
  const directory = await mkdtemp(join(tmpdir(), "rila-air-quality-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { historyFile: join(directory, "history.json"), outputFile: join(directory, "public.json"), historyUrl: "", archiveDays: 0, ...extra };
}

test("UTC timestamps preserve the actual observation time", () => {
  assert.equal(measurementTimestamp("2026-10-02 11:59:01"), "2026-10-02T11:59:01.000Z");
  assert.equal(measurementTimestamp("2026-10-02T14:59:01+03:00"), "2026-10-02T11:59:01.000Z");
  assert.equal(measurementTimestamp("not a date"), null);
  assert.equal(measurementTimestamp(null), null);
});

test("API keeps outdoor regional P1/PM10 and P2/PM2.5 and ignores sea-level pressure", () => {
  const parsed = parseAirQualityApi([
    raw(),
    raw({ location: { ...raw().location, indoor: 1 } }),
    raw({ location: { ...raw().location, latitude: "43" } }),
    raw({ sensordatavalues: [{ value_type: "pressure_sealevel", value: "101320" }] }),
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "43449");
  assert.equal(parsed[0].townId, "dupnitsa");
  assert.deepEqual(parsed[0].points, [{ timestamp: "2026-10-02T11:59:01.000Z", pm10: 3.28, pm25: 2.6 }]);
});

test("Rila pressure is converted from Pa exactly once, with invalid channels filtered independently", () => {
  const pressure = (value, extra = []) => raw({
    sensor: { id: 7882, sensor_type: { name: "BMP180" } },
    sensordatavalues: [{ value_type: "pressure", value }, ...extra],
  });
  const parsed = parseAirQualityApi([pressure("92227"), pressure(0), pressure(61449), pressure("bad"), pressure(162975, [{ value_type: "temperature", value: "0" }])]);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].points[0].pressure, 922.27);
  assert.deepEqual(parsed[1].points[0], { timestamp: "2026-10-02T11:59:01.000Z", temperature: 0 });
  const stored = mergeAirQualityStations([parsed], now);
  assert.equal(stored[0].points[0].pressure, 922.27);
  assert.deepEqual(mergeAirQualityStations([stored], now), stored);
});

test("outdoor weather sensors are discovered by coordinates, not fixed IDs or a PM reading", () => {
  const location = { ...raw().location, id: 95128, latitude: "42.128", longitude: "23.224" };
  const sensor = { id: 101312, sensor_type: { name: "BME280" } };
  const weather = (temp, rh) => raw({ location, sensor, sensordatavalues: [
    { value_type: "temperature", value: temp }, { value_type: "humidity", value: rh },
  ] });
  const rows = parseAirQualityApi([weather("-3.5", "90.1"), weather("0", ""), weather("-143.02", 74),
    weather(null, -1), weather(false, "101"), { ...weather(15, 60), location: { ...location, indoor: 1 } }]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].townId, "pastra");
  assert.equal(rows[0].locationId, "95128");
  assert.equal(rows[0].points[0].temperature, -3.5);
  assert.equal(rows[0].points[0].humidity, 90.1);
  assert.equal(rows[1].points[0].temperature, 0);
  assert.equal(rows[1].points[0].humidity, undefined);
  assert.equal(rows[2].points[0].temperature, undefined);
  assert.equal(rows[2].points[0].humidity, 74);
});

test("partial climate readings in the same slot retain their own last real times", () => {
  const readings = [
    { timestamp: "2026-10-02T11:42:00.000Z", temperature: -1, humidity: 68 },
    { timestamp: "2026-10-02T11:46:00.000Z", temperature: 0 },
  ];
  const merged = mergeAirQualityStations([[{ ...station, points: readings }]], now);
  assert.deepEqual(merged[0].points, [{ timestamp: readings[0].timestamp, humidity: 68 }, readings[1]]);
  assert.deepEqual(mergeAirQualityStations([merged, merged], now), merged);
});

test("missing, invalid and negative particle values stay missing, while zero is valid", () => {
  for (const missing of [null, "", " ", "NaN", "-1", false]) {
    const parsed = parseAirQualityApi([raw({ sensordatavalues: [{ value_type: "P1", value: missing }, { value_type: "P2", value: "0" }] })]);
    assert.deepEqual(parsed[0].points[0], { timestamp: "2026-10-02T11:59:01.000Z", pm10: null, pm25: 0 });
  }
});

test("history retains at most one actual sample per 20-minute slot and expires old or future data", () => {
  const history = { ...station, points: [
    { timestamp: "2025-09-20T00:00:00Z", pm10: 100, pm25: 100 },
    { timestamp: "2026-10-02T12:01:00Z", pm10: 100, pm25: 100 },
    { timestamp: "2026-10-02T11:42:00Z", pm10: 10, pm25: 5 },
    { timestamp: "2026-10-02T11:22:00Z", pm10: 8, pm25: null },
  ] };
  const result = mergeAirQualityStations([[history], [station], [station]], now);
  assert.deepEqual(result[0].points, [
    { timestamp: "2026-10-02T11:22:00.000Z", pm10: 8, pm25: null },
    { timestamp: "2026-10-02T11:59:01.000Z", pm10: 3.28, pm25: 2.6 },
  ]);
});

test("archive CSV rejects foreign sensors and distant historical locations", () => {
  const mixed = `${csv}43450;SDS011;29041;42.266;23.110;2026-10-01T00:02:31;999;;;999;;\n43449;SDS011;29041;42.350;23.550;2026-10-01T00:03:31;999;;;999;;\n`;
  const parsed = parseAirQualityArchive(mixed, station);
  assert.deepEqual(parsed.points, [{ timestamp: "2026-10-01T00:01:31.000Z", pm10: 3.28, pm25: 2.6 }]);
  assert.throws(() => parseAirQualityArchive("<!doctype html>", station));
});

test("Pasztra's previously imported BME280 archive is revisited once to recover pressure", async (t) => {
  const weather = raw({
    sensor: { id: 101312, sensor_type: { name: "BME280" } },
    location: { ...raw().location, id: 95128, latitude: "42.128", longitude: "23.224" },
    sensordatavalues: [{ value_type: "temperature", value: "0" }, { value_type: "humidity", value: "78" }],
  });
  let archiveUrl;
  let archiveRequests = 0;
  const options = await isolatedOptions(t, { archiveDays: 1, fetchImpl: async (url) => {
    if (!url.includes("archive.sensor.community")) return Response.json([weather]);
    archiveRequests++;
    archiveUrl = url;
    return new Response("sensor_id;sensor_type;location;lat;lon;timestamp;pressure;altitude;pressure_sealevel;temperature;humidity\n"
      + "101312;BME280;95128;42.128;23.224;2026-10-01T00:02:14;93153.84;;;0.75;69.88\n");
  } });
  await writeFile(options.historyFile, JSON.stringify({
    source: "measured",
    stations: parseAirQualityApi([{ ...weather, timestamp: "2026-10-01 00:02:14" }]),
    collection: { archiveChecks: { "101312/2026-10-01": { status: "ok", checkedAt: "2026-10-02T03:00:00Z" } } },
  }));
  const result = await fetchAirQuality(now, options);
  assert.match(archiveUrl, /2026-10-01_bme280_sensor_101312\.csv$/);
  assert.equal(result.stations[0].locationId, "95128");
  assert.deepEqual(result.stations[0].points, [
    { timestamp: "2026-10-01T00:02:14.000Z", temperature: 0.75, humidity: 69.88, pressure: 931.5384 },
    { timestamp: "2026-10-02T11:59:01.000Z", temperature: 0, humidity: 78 },
  ]);
  // Past the normal six-hour retry window, the completed import should still be skipped.
  await fetchAirQuality(new Date("2026-10-02T19:00:00Z"), options);
  assert.equal(archiveRequests, 1);
});

test("an API outage publishes retained measurements with stale status and original update time", async (t) => {
  const options = await isolatedOptions(t, { fetchImpl: async () => { throw new Error("offline"); } });
  await writeFile(options.historyFile, JSON.stringify({ stations: [station] }));
  const result = await fetchAirQuality(now, options);
  assert.equal(result.status, "stale");
  assert.equal(result.updatedAt, "2026-10-02T11:59:01.000Z");
  assert.equal(result.checkedAt, now.toISOString());
  assert.equal(result.error, "offline");
  assert.equal(result.coverage.sampleCount, 1);
  assert.deepEqual(JSON.parse(await readFile(options.outputFile, "utf8")), result);
});

test("a complete outage without history publishes an explicit empty state", async (t) => {
  const options = await isolatedOptions(t, { fetchImpl: async () => { throw new Error("offline"); } });
  const result = await fetchAirQuality(now, options);
  assert.equal(result.source, "measured");
  assert.equal(result.status, "unavailable");
  assert.equal(result.updatedAt, null);
  assert.deepEqual(result.stations, []);
  assert.equal(result.coverage.sampleCount, 0);
});

test("published history restores the cache and completed archive days are not fetched again", async (t) => {
  let archiveRequests = 0;
  const historyUrl = "https://example.test/air-quality.json";
  const options = await isolatedOptions(t, { historyUrl, archiveDays: 1, fetchImpl: async (url) => {
    if (url === historyUrl) return { ok: true, json: async () => ({ stations: [station] }) };
    if (url.includes("archive.sensor.community")) {
      archiveRequests += 1;
      return { ok: true, text: async () => csv };
    }
    return { ok: true, json: async () => [raw()] };
  } });
  const first = await fetchAirQuality(now, options);
  assert.equal(first.status, "ok");
  assert.equal(first.stations[0].points.length, 2);
  assert.equal(first.coverage.archiveDays, 1);
  const second = await fetchAirQuality(now, options);
  assert.equal(archiveRequests, 1);
  assert.deepEqual(second.stations, first.stations);
});

test("a failed archive request remains retryable instead of becoming a completed day", async (t) => {
  let archiveRequests = 0;
  const options = await isolatedOptions(t, { archiveDays: 1, fetchImpl: async (url) => {
    if (url.includes("archive.sensor.community")) {
      archiveRequests += 1;
      return archiveRequests === 1 ? { ok: false, status: 404 } : { ok: true, text: async () => csv };
    }
    return { ok: true, json: async () => [raw()] };
  } });
  const first = await fetchAirQuality(now, options);
  assert.equal(first.collection.archiveChecks["43449/2026-10-01"].status, "failed");
  await fetchAirQuality(new Date("2026-10-02T13:00:00Z"), options);
  assert.equal(archiveRequests, 1);
  const retried = await fetchAirQuality(new Date("2026-10-02T19:00:00Z"), options);
  assert.equal(archiveRequests, 2);
  assert.equal(retried.collection.archiveChecks["43449/2026-10-01"].status, "ok");
});
