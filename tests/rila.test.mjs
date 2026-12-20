import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/blocks/air-quality/airQualityData.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace('"../../timeZone"', JSON.stringify(new URL("../shared/timeZone.mjs", import.meta.url).href))
  .replace('"../../../shared/climateInsights.mjs"', JSON.stringify(new URL("../shared/climateInsights.mjs", import.meta.url).href))
  .replace('"../../../shared/rila.mjs"', JSON.stringify(new URL("../shared/rila.mjs", import.meta.url).href));
const { summarizeRegion, townTrend, freshness } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

const start = Date.parse("2026-12-19T22:00:00Z");
const end = start + 24 * 3_600_000;
const now = start + 59 * 60_000;
const reading = (min, data) => ({ timestamp: new Date(start + min * 60_000).toISOString(), ...data });
const instrument = (id, locationId, points) => ({ id, locationId, points, latitude: 42.128, longitude: 23.224 });

test("Rila: a shared PM and climate site is counted once; zero is a reading and missing stays empty", () => {
  const { towns, sites, freshSites } = summarizeRegion([
    instrument("pm", "one", [reading(5, { pm25: 4 })]),
    instrument("climate", "one", [reading(5, { temperature: 0 }), reading(65, { temperature: 28, humidity: 45 })]),
    instrument("old", "two", [reading(-1500, { temperature: 22, humidity: 37 })]),
  ], start, end, now);
  assert.equal(sites, 2);
  assert.equal(freshSites, 1);
  assert.equal(towns[0].id, "pastra");
  assert.equal(towns[0].metrics.temperature.value, 0);
  assert.equal(towns[0].metrics.humidity.value, null);
  const old = towns[0].metrics.humidity.reports[0];
  assert.match(freshness(old.latest, now), /24 órája/);
  assert.deepEqual(townTrend(towns[0], "humidity", start, end, now).points, []);
});

test("Rila: map, tiles and trend give equal weight to instruments; coverage counts distinct elapsed slots", () => {
  const { towns } = summarizeRegion([
    instrument("a", "one", [reading(5, { pm25: 2 }), reading(25, { pm25: 6 })]),
    instrument("b", "two", [reading(4, { pm25: 12 })]),
  ], start, end, now);
  assert.equal(towns[0].metrics.pm25.value, 8);
  const trend = townTrend(towns[0], "pm25", start, end, now);
  assert.equal(trend.samples, 3);
  assert.equal(trend.coverage, 200 / 3);
  assert.deepEqual(trend.points, [reading(0, { pm25: 8 })]);
});

test("Rila: humidity is derived per real pair, never from town averages, neighbours or different times", () => {
  const { towns: [town] } = summarizeRegion([
    instrument("a", "one", [reading(1, { temperature: 0, humidity: 100, pressure: 923 }), reading(25, { temperature: 20, humidity: 50 })]),
    instrument("b", "two", [reading(1, { temperature: 30 }), reading(21, { humidity: 99, pressure: 1629 })]),
    instrument("c", "two", [reading(1, { humidity: 70 }), reading(65, { temperature: 20, humidity: 90 })]),
  ], start, end, now);
  assert.equal(town.metrics.absoluteHumidity.count, 1);
  assert.equal(town.metrics.pressure.value, 923);
  const trend = townTrend(town, "absoluteHumidity", start, end, now);
  assert.equal(trend.samples, 2);
  assert.ok(Math.abs(trend.points[0].absoluteHumidity - 6.74) < .02);
  assert.equal(town.metrics.absoluteHumidity.value, trend.points[0].absoluteHumidity);
  assert.deepEqual(townTrend(town, "pressure", start, end, now).points, [reading(0, { pressure: 923 })]);
});

test("Rila: daily averages follow Bulgaria's calendar and never fill gaps", () => {
  const monthEnd = start + 31 * 86_400_000;
  const { towns } = summarizeRegion([instrument("a", "one", [
    reading(-1, { temperature: 15 }), reading(5, { temperature: -2 }), reading(23 * 60, { temperature: 2 }),
    reading(2 * 24 * 60 + 15, { temperature: 4 }),
  ])], start, monthEnd, monthEnd);
  const trend = townTrend(towns[0], "temperature", start, monthEnd, monthEnd);
  assert.equal(trend.resolution, "day");
  assert.deepEqual(trend.points, [reading(0, { temperature: 0 }), reading(2 * 24 * 60, { temperature: 4 })]);
});
