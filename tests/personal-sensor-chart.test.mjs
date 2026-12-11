import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { calendarDate } from "../shared/timeZone.mjs";

async function moduleUrl(path, replacements) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  let output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const [key, value] of Object.entries(replacements)) output = output.replaceAll(`"${key}"`, JSON.stringify(value));
  return `data:text/javascript;base64,${Buffer.from(output).toString("base64")}`;
}
const timeUrl = new URL("../shared/timeZone.mjs", import.meta.url).href;
const climateUrl = new URL("../shared/climateValidity.mjs", import.meta.url).href;
const dateUrl = await moduleUrl("../src/dateUtils.ts", { "./timeZone": timeUrl });
const sensorUrl = await moduleUrl("../src/blocks/personal-sensor/sensorData.ts", {
  "../../timeZone": timeUrl, "../../dateUtils": dateUrl, "../../../shared/climateValidity.mjs": climateUrl,
});
const { currentTemperatures, sensorChartData, recentSensorTrend, thermostatSensorPoints, goveeSensorPoints, sensorChartReadout } = await import(sensorUrl);
const points = [
  { timestamp: "2026-10-30T10:00:00Z", pm25: 0, temperature: 0, pressure: 1000 },
  { timestamp: "2026-10-30T10:10:00Z", pm25: 6, temperature: 2 },
  { timestamp: "2026-10-30T12:00:00Z", humidity: 50 },
  { timestamp: "2026-10-31T10:00:00Z", pm25: 99 },
];
const anchor = calendarDate(2026, 10, 30, 12);
const now = Date.parse("2026-10-30T13:00:00Z");

test("the cover uses the temperature and clock from each source without treating absence as zero", () => {
  const outsideAt = "2026-10-30T12:50:00Z", largeHouseAt = "2026-10-30T12:05:00Z", smallHouseAt = "2026-10-30T12:55:00Z";
  const snapshot = {
    checkedAt: "2026-10-30T13:00:00Z",
    latest: { temperature: { value: 0, timestamp: outsideAt } },
    thermostat: { status: "ok", maxAgeMinutes: 45, points: [{ value: 9.3, timestamp: largeHouseAt }] },
    govee: { status: "stale", points: [{ temperature: 7.3, humidity: 62, timestamp: smallHouseAt }] },
  };
  assert.deepEqual(currentTemperatures(snapshot, now), {
    outside: { value: 0, timestamp: outsideAt, stale: false },
    largeHouse: { value: 9.3, timestamp: largeHouseAt, stale: true },
    smallHouse: { value: 7.3, timestamp: smallHouseAt, stale: true },
  });
  assert.deepEqual(currentTemperatures(null, now), { outside: null, largeHouse: null, smallHouse: null });
  assert.equal(currentTemperatures(snapshot, Date.parse(outsideAt) - 1).outside, null, "future readings stay empty");
  assert.equal(currentTemperatures({ ...snapshot, govee: { ...snapshot.govee, status: "ok" } }, now).smallHouse.stale, false);
});

test("daily chart keeps real zero values and never adds missing or future points", () => {
  const result = sensorChartData(points, "day", anchor, "", "", now);
  assert.equal(result.resolution, "sample");
  assert.equal(result.data.length, 3);
  assert.equal(result.data[0].pm25, 0);
  assert.equal(result.data[0].temperature, 0);
  assert.equal(result.data[2].pm25, undefined);
});

test("weekly and monthly averages only use the available values", () => {
  const week = sensorChartData(points, "week", anchor, "", "", now);
  assert.equal(week.resolution, "hour");
  assert.equal(week.data[0].pm25, 3);
  assert.equal(week.data[0].temperature, 1);
  assert.equal(week.data[1].pm25, undefined);
  assert.equal(week.data[0].ranges, undefined);
  const month = sensorChartData(points, "month", anchor, "", "", now);
  assert.equal(month.resolution, "day");
  assert.equal(month.data[0].humidity, 50);
  assert.equal(month.data[0].pm25, 3);
  assert.deepEqual(month.data[0].ranges, {
    pm25: { min: 0, max: 6 }, temperature: { min: 0, max: 2 },
    humidity: { min: 50, max: 50 }, pressure: { min: 1000, max: 1000 },
  });
});

test("one-hour change compares matching real samples and accepts zero Celsius", () => {
  const end = Date.parse("2026-10-30T12:00:00Z");
  const history = Array.from({ length: 7 }, (_, index) => {
    const timestamp = new Date(end - (6 - index) * 10 * 60_000).toISOString();
    return { timestamp, temperature: index, humidity: 60 - index, observedAt: { temperature: timestamp, humidity: timestamp } };
  });
  const latestTemp = { value: 6, timestamp: history.at(-1).observedAt.temperature };
  const latestHumidity = { value: 54, timestamp: history.at(-1).observedAt.humidity };
  assert.equal(recentSensorTrend(history, "temperature", latestTemp, end).delta, 6);
  assert.equal(recentSensorTrend(history, "humidity", latestHumidity, end).delta, -6);
  assert.equal(recentSensorTrend(history, "temperature", { ...latestTemp, value: 0 }, end), null, "the displayed value must match the latest stored measurement");
  assert.equal(recentSensorTrend(history, "temperature", latestTemp, end + 31 * 60_000), null, "stale measurements do not get a current arrow");
  assert.equal(recentSensorTrend(history, "temperature", latestTemp, end - 1), null, "future samples are rejected");
  assert.equal(recentSensorTrend(history.filter((_, index) => index < 2 || index > 4), "temperature", latestTemp, end), null, "large gaps suppress the trend");
  assert.equal(recentSensorTrend(history.slice(2), "temperature", latestTemp, end), null, "the baseline must be close to an hour ago");
  assert.equal(recentSensorTrend(history.map(({ observedAt, ...point }) => point), "temperature", latestTemp, end), null, "bucket time is not the real measurement time");
});

test("monthly ranges use Bulgarian calendar boundaries and skip future observations", () => {
  const data = [
    { timestamp: "2026-10-15T20:50:00Z", temperature: -1 },
    { timestamp: "2026-10-15T21:00:00Z", temperature: 0, humidity: 55 },
    { timestamp: "2026-10-15T21:10:00Z", temperature: 3, humidity: 45, observedAt: { humidity: "2026-10-15T21:19:00Z" } },
  ];
  const month = sensorChartData(data, "month", anchor, "", "", Date.parse("2026-10-15T21:12:00Z"));
  assert.deepEqual(month.data.map((point) => [point.timestamp, point.temperature, point.ranges]), [
    ["2026-10-14T21:00:00.000Z", -1, { temperature: { min: -1, max: -1 } }],
    ["2026-10-15T21:00:00.000Z", 1.5, { temperature: { min: 0, max: 3 }, humidity: { min: 55, max: 55 } }],
  ]);
});

test("outdoor and indoor data use a common display time without filling the other source's gaps", () => {
  const indoors = thermostatSensorPoints([
    { timestamp: "2026-10-30T10:01:30Z", value: 9.3 },
    { timestamp: "2026-10-30T10:08:00Z", value: 9.7 },
    { timestamp: "2026-10-30T11:03:00Z", value: 0 },
    { timestamp: "2026-10-30T13:03:00Z", value: 50 },
  ], now);
  assert.equal(indoors.length, 2);
  assert.equal(indoors[0].timestamp, "2026-10-30T10:00:00.000Z");
  assert.equal(indoors[0].observedAt.indoorTemperature, "2026-10-30T10:08:00Z");
  const show = (rows, period) => sensorChartData(rows, period, anchor, "", "", now).data;
  const readout = (period) => sensorChartReadout([
    { key: "temperature", data: show(points, period) }, { key: "indoorTemperature", data: show(indoors, period) },
  ]);
  const day = readout("day");
  assert.deepEqual(day.map((row) => [row.temperature, row.indoorTemperature]), [[0, 9.7], [2, undefined], [undefined, 0]]);
  const month = readout("month");
  assert.deepEqual(month[0].ranges.temperature, { min: 0, max: 2 });
  assert.deepEqual(month[0].ranges.indoorTemperature, { min: 0, max: 9.7 });
});

test("Govee temperatures and humidity share a chart with the right units, preserving each source's gaps", () => {
  const govee = goveeSensorPoints([
    { timestamp: "2026-10-30T10:05:00Z", temperature: 9.3, humidity: 63.6 },
    { timestamp: "2026-10-30T10:09:00Z", temperature: 9.4, humidity: 64 },
    { timestamp: "2026-10-30T11:05:00Z", temperature: 0, humidity: 65 },
    { timestamp: "2026-10-30T12:05:00Z", temperature: 20, humidity: null },
    { timestamp: "2026-10-30T13:05:00Z", temperature: 50, humidity: 70 },
  ], now);
  const show = (rows, period) => sensorChartData(rows, period, anchor, "", "", now).data;
  const outdoorDay = show(points, "day");
  const goveeDay = show(govee, "day");
  assert.deepEqual(sensorChartReadout([
    { key: "temperature", data: outdoorDay }, { key: "goveeTemperature", data: goveeDay },
  ]).map((row) => [row.temperature, row.goveeTemperature, row.goveeHumidity]), [[0, 9.4, undefined], [2, undefined, undefined], [undefined, 0, undefined]]);
  assert.deepEqual(sensorChartReadout([
    { key: "humidity", data: outdoorDay }, { key: "goveeHumidity", data: goveeDay },
  ]).map((row) => [row.humidity, row.goveeHumidity, row.goveeTemperature]), [[undefined, 64, undefined], [undefined, 65, undefined], [50, undefined, undefined]]);
  const month = show(govee, "month");
  assert.deepEqual(month[0].ranges, { goveeTemperature: { min: 0, max: 9.4 }, goveeHumidity: { min: 64, max: 65 } });
});
