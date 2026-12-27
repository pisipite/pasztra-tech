import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { fetchPersonalSensor, mergePersonalSensorPoints, parsePersonalSensorCsv, personalSensorArchivePaths } from "../scripts/personal-sensor.mjs";
import { collectPersonalStation } from "../scripts/personal-sensor-community.mjs";
import { PERSONAL_SENSOR_SOURCE as source } from "../scripts/data-sources/personal-sensor-source.mjs";

const chip = "esp8266-13753058";
const header = "Time;SDS_P1;SDS_P2;BME280_temperature;BME280_humidity;BME280_pressure\n";
const csv = header + "2026/10/30 20:04:43;14.98;4.75;0;42.63;101333.81\n2026/10/30 20:07:09;;;1.5;43.85;101333.75\n";
const todayPath = `data_csv/csv-files/2026-10-30/data-${chip}-2026-10-30.csv`;
const zipPath = `data_csv/2026/09/data-${chip}-2026-09.zip`;
const html = `<a href='${todayPath}'>today</a><a href='${zipPath}'>history</a><a href='https://bad.test/${todayPath}'>bad</a>`;
const now = new Date("2026-10-30T20:08:00Z");

const pmPacket = (timestamp, values, id = 101311) => ({
  timestamp, sensor: { id, sensor_type: { name: "SDS011" } },
  location: { country: "BG", indoor: 0, latitude: "42.128", longitude: "23.224" },
  sensordatavalues: Object.entries(values).map(([value_type, value]) => ({ value_type, value })),
});

test("the personal chart gets real PM during a Madavi outage, then merges recovered data without duplicates", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-pm-"));
  const options = { historyFile: join(root, "history.json"), outputFile: join(root, "public.json"), thermostat: { env: {} } };
  let recovered = false;
  const fetchImpl = async (url) => {
    if (url.pathname === "/airrohr/v1/sensor/101312/") return Response.json([]);
    if (url.hostname === "data.sensor.community") {
      assert.equal(url.pathname, "/airrohr/v1/sensor/101311/");
      return Response.json([
        pmPacket("2026-10-30 20:05:12", { P1: "12.77", P2: "0" }),
        pmPacket("2026-10-30 20:06:00", { P1: "", P2: "-1" }),
        pmPacket("2026-10-30 20:07:00", { P1: "888" }, 101312),
        pmPacket("2026-10-31 00:01:00", { P1: "999" }),
      ]);
    }
    if (recovered && url.pathname === "/csvfiles.php") return new Response(`<a href='${todayPath}'>today</a>`);
    if (recovered && url.pathname.endsWith(todayPath)) return new Response(csv);
    throw new Error("offline");
  };
  const first = await fetchPersonalSensor(now, { ...options, fetchImpl });
  assert.deepEqual(first.latest.pm25, { timestamp: "2026-10-30T20:05:12.000Z", value: 0 });
  assert.equal(first.latest.pm10.value, 12.77);
  assert.equal(first.latest.temperature, undefined);
  assert.equal(first.points.length, 1);
  recovered = true;
  const next = await fetchPersonalSensor(now, { ...options, fetchImpl });
  assert.deepEqual(next.latest.pm10, first.latest.pm10);
  assert.deepEqual(next.latest.pm25, first.latest.pm25);
  assert.equal(next.latest.temperature.value, 1.5);
  assert.equal(next.points.length, 1);
  const offline = await fetchPersonalSensor(new Date(now.getTime() + 3_600_000), { ...options, fetchImpl: async () => { throw Error("offline"); } });
  assert.deepEqual(offline.points, next.points);
  assert.equal(offline.updatedAt, next.updatedAt);
});

test("the outdoor BME uses its own live readings and archive even when Madavi is down and PM backfill is done", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-bme-"));
  const day = "2026-10-29";
  const options = { historyFile: join(root, "history.json"), outputFile: join(root, "public.json"), thermostat: { env: {} } };
  const alreadyRead = { since: day, days: { [day]: "done" } };
  await writeFile(options.historyFile, JSON.stringify({ sensorId: chip, collection: { pmArchive: alreadyRead, climateArchive: alreadyRead } }));
  const climateUrls = [];
  const bme = (time, values) => ({ ...pmPacket(time, values), sensor: { id: 101312, sensor_type: { name: "BME280" } } });
  let recover = false;
  const fetchImpl = async (url) => {
    if (url.pathname === "/airrohr/v1/sensor/101312/") return Response.json([
      bme("2026-10-30 20:05:12", { temperature: "0", humidity: "85.09", pressure: "92700", pressure_at_sealevel: "102500", P1: "400" }),
      bme("2026-10-30 20:06:00", { temperature: "", humidity: "101" }),
      bme("2026-10-30 21:00:00", { temperature: "42", humidity: "90" }),
      pmPacket("2026-10-30 20:06:10", { temperature: "50" }),
    ]);
    if (url.pathname === `/${day}/${day}_bme280_sensor_101312.csv`) {
      climateUrls.push(url.pathname);
      return new Response("sensor_id;sensor_type;lat;lon;timestamp;temperature;humidity;pressure\n"
        + "101312;BME280;42.128;23.224;2026-10-29T23:51:01;-2;80;92635\n"
        + "101312;BME280;42.128;23.224;2026-10-29T23:56:30;;81\n"
        + "101311;SDS011;42.128;23.224;2026-10-29T23:59:00;99;99\n");
    }
    if (recover && url.pathname === "/csvfiles.php") return new Response(`<a href='${todayPath}'>today</a>`);
    if (recover && url.pathname.endsWith(todayPath)) return new Response(csv);
    throw new Error("offline");
  };
  const first = await fetchPersonalSensor(now, { ...options, fetchImpl });
  assert.deepEqual(first.latest.temperature, { value: 0, timestamp: "2026-10-30T20:05:12.000Z" });
  assert.deepEqual(first.latest.humidity, { value: 85.09, timestamp: first.latest.temperature.timestamp });
  assert.equal(first.climateFresh, true);
  assert.deepEqual(first.latest.pressure, { value: 927, timestamp: first.latest.temperature.timestamp });
  assert.equal(first.points[0].pressure, 926.35, "replays archives completed by the temperature/RH-only collector");
  assert.equal(first.latest.pm10, undefined);
  assert.equal(first.points.length, 2);
  assert.equal(first.points[0].temperature, -2);
  assert.equal(first.points[0].humidity, 81);
  assert.equal(first.points[0].observedAt.temperature, day + "T23:51:01.000Z");
  assert.equal(first.points[0].observedAt.humidity, day + "T23:56:30.000Z");
  assert.equal(first.collection.climateArchive.days[day], "done");
  assert.equal(first.collection.pmArchive.days[day], "done");
  recover = true;
  const second = await fetchPersonalSensor(now, { ...options, fetchImpl });
  assert.equal(second.points.length, 2);
  assert.equal(second.latest.temperature.value, 1.5, "a newer Madavi observation wins");
  assert.equal(second.latest.humidity.value, 43.85);
  assert.equal(climateUrls.length, 1);
  const offline = await fetchPersonalSensor(new Date(now.getTime() + 3_600_000), { ...options, fetchImpl: async () => { throw Error("offline"); } });
  assert.deepEqual(offline.latest, second.latest);
  assert.equal(offline.climateFresh, false);
});

test("late PM archives retry after cooldown, fill only their station and UTC day, and never redownload a completed day", async () => {
  const collectPersonalPm = (...args) => collectPersonalStation(source.pm, ...args);
  const day = "2026-10-29";
  const firstTry = new Date("2026-10-30T01:00:00Z");
  const tried = [];
  let available = false;
  const read = async (url) => {
    if (url.hostname === "data.sensor.community") return Response.json([]);
    tried.push(url.pathname);
    if (!available) throw Error("HTTP 404");
    return new Response("sensor_id;sensor_type;lat;lon;timestamp;P1;P2\n"
      + "101311;SDS011;42.128;23.224;2026-10-29T23:59:15;9;3.5\n"
      + "101311;SDS011;42.128;23.224;2026-10-30T00:01:00;99;99\n"
      + "99999;SDS011;42.128;23.224;2026-10-29T23:58:15;99;99\n");
  };
  const first = await collectPersonalPm(firstTry, read, { since: day, days: {} });
  assert.deepEqual(first.archived, []);
  available = true;
  const early = await collectPersonalPm(new Date("2026-10-30T06:59:00Z"), read, first.state);
  assert.deepEqual(early.archived, []);
  assert.equal(tried.length, 1);
  const late = await collectPersonalPm(now, read, early.state);
  assert.deepEqual(late.archived, [{ timestamp: "2026-10-29T23:59:15.000Z", pm10: 9, pm25: 3.5 }]);
  assert.equal(late.state.days[day], "done");
  assert.deepEqual((await collectPersonalPm(now, read, late.state)).archived, []);
  assert.deepEqual(tried, Array(2).fill("/2026-10-29/2026-10-29_sds011_sensor_101311.csv"));
});

test("SDS and BME values, UTC and pressure units are parsed without inventing zeros", () => {
  const rows = parsePersonalSensorCsv(csv);
  assert.equal(rows[0].timestamp, "2026-10-30T20:04:43.000Z");
  assert.equal(rows[0].pm10, 14.98);
  assert.equal(rows[0].pm25, 4.75);
  assert.equal(rows[0].temperature, 0);
  assert.ok(Math.abs(rows[0].pressure - 1013.3381) < 1e-8);
  assert.equal(rows[1].pm10, null);
  assert.throws(() => parsePersonalSensorCsv("<html>error</html>"));
});

test("only exact paths for the requested chip and date are accepted", () => {
  assert.deepEqual(personalSensorArchivePaths(html), [todayPath, zipPath]);
  assert.deepEqual(personalSensorArchivePaths(`<a href='data_csv/csv-files/2026-10-30/data-esp8266-000-2026-10-30.csv'>x</a>`), []);
});

test("each metric keeps its own real observation timestamp inside a bucket", () => {
  const points = mergePersonalSensorPoints([parsePersonalSensorCsv(csv)], now);
  assert.equal(points.length, 1);
  assert.equal(points[0].pm25, 4.75);
  assert.equal(points[0].temperature, 1.5);
  assert.equal(points[0].observedAt.pm25, "2026-10-30T20:04:43.000Z");
  assert.equal(points[0].observedAt.temperature, "2026-10-30T20:07:09.000Z");
});

test("invalid cached values do not become measurements", () => {
  const points = mergePersonalSensorPoints([[{ timestamp: now.toISOString(), pm25: false, pm10: -1, humidity: 140, temperature: 0 }]], now);
  assert.equal(points.length, 1);
  assert.equal(points[0].temperature, 0);
  assert.equal(points[0].pm25, undefined);
  assert.equal(points[0].pm10, undefined);
  assert.equal(points[0].humidity, undefined);
});

test("a different chip's cached data is never attributed to this sensor", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-sensor-other-"));
  const historyFile = join(root, "history.json"), outputFile = join(root, "public.json");
  await writeFile(historyFile, JSON.stringify({ sensorId: "esp8266-other", points: [{ timestamp: now.toISOString(), pm25: 12 }] }));
  const result = await fetchPersonalSensor(now, { historyFile, outputFile, fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(result.status, "unavailable");
  assert.deepEqual(result.points, []);
});

test("collector backfills the archive and preserves measurements during an outage", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-sensor-"));
  const historyFile = join(root, "history.json"), outputFile = join(root, "public.json");
  const archive = zipSync({ "data.csv": strToU8(header + "2026/09/02 12:00:00;4;2;17;60;100000\n") });
  const fetchImpl = async (url) => {
    const path = String(url);
    if (path.includes("csvfiles.php")) return new Response(html);
    if (path.endsWith(todayPath)) return new Response(csv);
    if (path.endsWith(zipPath)) return new Response(archive);
    if (url.hostname === "api.open-meteo.com") return Response.json(url.searchParams.get("latitude").split(",").map((_, index) => ({
      current: { temperature_2m: index === 1 ? 1.5 : 15, relative_humidity_2m: 44, time: Date.parse("2026-10-30T20:00:00Z") / 1000 },
    })));
    throw new Error("Unexpected URL");
  };
  const first = await fetchPersonalSensor(now, { historyFile, outputFile, fetchImpl });
  assert.equal(first.status, "ok");
  assert.equal(first.points.length, 2);
  assert.equal(first.latest.pm25.value, 4.75);
  assert.equal(first.latest.temperature.value, 1.5);
  assert.equal(first.weatherTwins[0].city, "Athén");
  assert.equal(first.weatherTwins.length, 6);
  assert.equal(first.collection.archiveChecks[zipPath], true);
  const second = await fetchPersonalSensor(new Date(now.getTime() + 60_000), { historyFile, outputFile, fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(second.status, "stale");
  assert.equal(second.points.length, 2);
  assert.deepEqual(second.weatherTwins, first.weatherTwins, "the current city conditions stay available through the cache");
  assert.equal(JSON.parse(await readFile(outputFile, "utf8")).latest.pm25.value, 4.75);
});

test("Tuya augments the public sensor snapshot without moving the device ID or the API credentials into it", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-sensor-tuya-"));
  const historyFile = join(root, "history.json"), outputFile = join(root, "public.json");
  const env = { TUYA_CLIENT_ID: "fixture-client", TUYA_CLIENT_SECRET: "fixture-secret", TUYA_DEVICE_ID: "fixture-device" };
  const timestamp = "2026-10-30T20:01:30.000Z";
  const clock = () => now.getTime();
  const fetchThermostat = async (url) => Response.json({ success: true, result: url.pathname === "/v1.0/token"
    ? { access_token: "fixture-token" } : { properties: [{ code: "temp_current", value: 93, time: Date.parse(timestamp) }] } });
  const fetchOutdoor = async (url) => {
    if (url.pathname.endsWith("csvfiles.php")) return new Response(`<a href='${todayPath}'>today</a>`);
    if (url.pathname.endsWith(todayPath)) return new Response(csv);
    return Response.json([]);
  };
  const refresh = (fetchImpl, thermostatEnv = env) => fetchPersonalSensor(now, { historyFile, outputFile, fetchImpl: fetchOutdoor,
    thermostat: { env: thermostatEnv, clock, fetchImpl, log: () => {} } });
  const first = await refresh(fetchThermostat);
  const json = await readFile(outputFile, "utf8");
  const privateData = JSON.parse(await readFile(historyFile, "utf8"));
  assert.equal(first.latest.temperature.value, 1.5);
  assert.equal(first.updatedAt, "2026-10-30T20:07:09.000Z");
  assert.deepEqual(JSON.parse(json).thermostat, {
    status: "ok", checkedAt: now.toISOString(), maxAgeMinutes: 45, points: [{ timestamp, value: 9.3 }],
  });
  assert.deepEqual(privateData.thermostatArchive.points, first.thermostat.points);
  for (const hidden of [...Object.values(env), "fixture-token", "thermostatArchive", privateData.thermostatArchive.deviceKey]) assert.ok(!json.includes(hidden));
  const stale = await refresh(async () => new Response(null, { status: 503 }));
  assert.equal(stale.thermostat.status, "stale");
  assert.deepEqual(stale.thermostat.points, first.thermostat.points);
  assert.equal(stale.status, "ok", "a Tuya outage does not make the outdoor sensor stale");
  const disabled = await refresh(fetchThermostat, {});
  assert.equal(disabled.thermostat, undefined);
});

test("the Govee snapshot is independent of the outdoor archive and a failed poll never creates a measurement", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-sensor-govee-"));
  const historyFile = join(root, "history.json"), outputFile = join(root, "public.json");
  const govee = { model: "H5179", room: "Nappali", checkedAt: now.toISOString(), status: "ok",
    points: [{ timestamp: now.toISOString(), temperature: 9.3, humidity: 63.6 }] };
  const refresh = (at, goveeSnapshot) => fetchPersonalSensor(at, {
    historyFile, outputFile, goveeSnapshot, thermostat: { env: {} }, fetchImpl: async () => new Response(null, { status: 503 }),
  });
  const first = await refresh(now, Promise.resolve(govee));
  assert.deepEqual(first.govee, govee);
  assert.deepEqual(first.points, []);
  const later = new Date(now.getTime() + 20 * 60_000);
  const stale = await refresh(later, Promise.resolve({ model: "H5179", room: "Másik helyiség", status: "unavailable", checkedAt: later.toISOString(), points: [] }));
  assert.deepEqual(stale.govee, { ...govee, status: "stale", checkedAt: later.toISOString() });
  assert.deepEqual((await refresh(later)).govee, stale.govee, "local outdoor refresh preserves the separately collected readings");
});

test("the published personal sensor reuses measured Sungrow temperatures and retains them through local refreshes", async () => {
  const root = await mkdtemp(join(tmpdir(), "personal-sensor-battery-"));
  const historyFile = join(root, "history.json"), outputFile = join(root, "public.json");
  const sample = { timestamp: "2026-10-30T20:04:43.000Z", valueC: -2.5 };
  const freezing = { timestamp: "2026-10-30T20:07:09.000Z", valueC: 0 };
  const refresh = (at, batteryTemperatureChart) => fetchPersonalSensor(at, {
    historyFile, outputFile, batteryTemperatureChart, thermostat: { env: {} }, fetchImpl: async () => new Response(null, { status: 503 }),
  });
  const first = await refresh(now, Promise.resolve([
    freezing, { ...sample, valueC: 12 }, sample, null,
    { timestamp: "2026-10-30T20:05:00Z", valueC: null },
    { timestamp: "2026-10-30T20:09:00Z", valueC: 17 },
    { timestamp: "2026-07-30T20:05:00Z", valueC: 45 },
  ]));
  assert.deepEqual(first.batteryTemperatureChart, [sample, freezing]);
  assert.deepEqual(first.points, []);
  assert.deepEqual(first.latest, {}, "battery readings do not enter the outdoor metrics or dew point");
  assert.deepEqual(JSON.parse(await readFile(outputFile, "utf8")).batteryTemperatureChart, [sample, freezing]);
  assert.equal(JSON.parse(await readFile(historyFile, "utf8")).batteryTemperatureChart, undefined, "the private Sungrow archive already holds these readings");
  const later = new Date(now.getTime() + 20 * 60_000);
  assert.deepEqual((await refresh(later)).batteryTemperatureChart, [sample, freezing]);
  const replacement = { ...freezing, valueC: 0.1 };
  assert.deepEqual((await refresh(later, [replacement])).batteryTemperatureChart, [sample, replacement]);
});
