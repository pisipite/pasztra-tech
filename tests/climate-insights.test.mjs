import assert from "node:assert/strict";
import test from "node:test";
import { absoluteHumidityGm3, dewPointC, freshSensorClimate, recentClimateChange } from "../shared/climateInsights.mjs";

test("own climate comparison requires fresh, close measurements and accepts zero Celsius", () => {
  const time = Date.parse("2026-11-01T13:00:00Z");
  const reading = (value, offset = 0) => ({ value, timestamp: new Date(time + offset * 60_000).toISOString() });
  const temperature = reading(0);
  assert.deepEqual(freshSensorClimate({ temperature, humidity: reading(55, -2) }, time), { temperatureC: 0, humidityPct: 55 });
  assert.equal(freshSensorClimate({ temperature, humidity: reading(55, -6) }, time), null);
  assert.equal(freshSensorClimate({ temperature, humidity: reading(55, 1) }, time), null);
  assert.equal(freshSensorClimate({ temperature, humidity: reading(0) }, time), null);
  assert.equal(freshSensorClimate({ temperature, humidity: reading(55) }, time + 31 * 60_000), null);
});

const NOW = Date.parse("2026-10-26T12:00:00Z");

test("absolute humidity estimates vapour density, including freezing and subzero air", () => {
  for (const [t, rh, expected] of [[20, 50, 8.62], [0.1, 90.08, 4.40], [0, 100, 4.85], [-5, 80, 2.73]]) {
    assert.ok(Math.abs(absoluteHumidityGm3(t, rh) - expected) < 0.02);
  }
  for (const [t, rh] of [[0, 0], [10, 101], [-143, 50], [null, 50], [25, undefined], [NaN, 30]]) {
    assert.equal(absoluteHumidityGm3(t, rh), null);
  }
});
const current = { temperatureC: 21.5, humidityPct: 58, updatedAt: new Date(NOW).toISOString() };
const history = Array.from({ length: 10 }, (_, index) => ({
  timestamp: new Date(NOW - (9 - index) * 20 * 60_000).toISOString(),
  temperature: index === 0 ? 22.1 : index === 9 ? 21.5 : 22,
  humidity: index === 0 ? 54 : index === 9 ? 58 : 56,
}));

test("dew point is a finite estimate from temperature and relative humidity", () => {
  assert.ok(Math.abs(dewPointC(20, 50) - 9.3) < 0.15);
  assert.equal(dewPointC(0, 100), 0, "zero Celsius is a valid reading");
  assert.equal(dewPointC(20, 0), null);
  assert.equal(dewPointC(Number.NaN, 50), null);
});

test("three-hour changes use actual covered, matching climate samples", () => {
  const change = recentClimateChange(history, current, NOW);
  assert.equal(change.status, "ok");
  assert.ok(Math.abs(change.temperatureDeltaC + 0.6) < 1e-10);
  assert.equal(change.humidityDeltaPoints, 4);
  assert.equal(change.from, history[0].timestamp);
});

test("missing endpoints, gaps and mismatched current readings do not create trends", () => {
  assert.equal(recentClimateChange(history.slice(2), current, NOW).status, "insufficient");
  assert.equal(recentClimateChange(history.filter((_, index) => index < 2 || index > 7), current, NOW).status, "insufficient");
  assert.equal(recentClimateChange(history, { ...current, temperatureC: 24 }, NOW).status, "insufficient");
  assert.equal(recentClimateChange(history, current, NOW + 61 * 60_000).status, "stale");
  assert.equal(recentClimateChange(history, current, NOW - 6 * 60_000).status, "stale");
});
