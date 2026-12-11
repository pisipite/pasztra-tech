import assert from "node:assert/strict";
import test from "node:test";
import { DATA_SOURCE_ENDPOINTS } from "../scripts/data-sources/endpoints.mjs";
import { fetchGoveeClimate, goveeArchiveKey, goveeSensorSnapshot, mergeGoveeHistory, sameGoveeDevice } from "../scripts/govee-climate.mjs";

const now = new Date("2026-12-11T09:18:41.000Z");
const env = { GOVEE_API_KEY: "test-key", GOVEE_DEVICE_SKU: "H5179", GOVEE_ROOM_NAME: "Nappali" };
const sensor = { sku: "H5179", device: "test-device", deviceName: "Hőmérő", capabilities: [{ instance: "sensorTemperature" }] };
const capability = (instance, value) => ({ instance, state: { value } });
const properties = [capability("online", true), capability("sensorTemperature", 48.74), capability("sensorHumidity", 63.6)];
const endpoints = DATA_SOURCE_ENDPOINTS.govee;
const mockApi = (devices, capabilities = properties) => async (url) => Response.json(url === endpoints.devicesApi
  ? { code: 200, data: devices } : { code: 200, payload: { capabilities } });

test("the configured H5179 provides Celsius temperature and RH through the existing read-only API", async () => {
  const calls = [];
  const reply = mockApi([{ ...sensor, device: "different-model", sku: "H5140" }, sensor]);
  const device = await fetchGoveeClimate(now, { env, fetchImpl: async (url, init) => {
    calls.push([url, init]);
    return reply(url);
  } });
  assert.deepEqual(calls.map(([url]) => url), [endpoints.devicesApi, endpoints.stateApi]);
  assert.equal(calls[0][1].method, undefined);
  assert.equal(calls[1][1].method, "POST");
  assert.deepEqual(JSON.parse(calls[1][1].body).payload, { sku: sensor.sku, device: sensor.device });
  for (const [url, init] of calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.headers["Govee-API-Key"], env.GOVEE_API_KEY);
    assert.ok(!url.includes(env.GOVEE_API_KEY));
  }
  assert.equal(device.temperatureC, 9.3);
  assert.equal(device.humidityPct, 63.6);
  const snapshot = goveeSensorSnapshot(device, mergeGoveeHistory([], device, now), now);
  assert.deepEqual(snapshot, { model: "H5179", room: "Nappali", checkedAt: now.toISOString(), status: "ok",
    points: [{ timestamp: now.toISOString(), temperature: 9.3, humidity: 63.6 }] });
  assert.ok(!JSON.stringify(snapshot).includes(sensor.device));
});

test("an explicit device never falls back to another sensor; a model match must be unambiguous", async () => {
  const fetchImpl = mockApi([sensor, { ...sensor, device: "other-device" }]);
  await assert.rejects(() => fetchGoveeClimate(now, { env, fetchImpl }), /GOVEE_DEVICE_ID/);
  await assert.rejects(() => fetchGoveeClimate(now, { env: { ...env, GOVEE_DEVICE_ID: "wrong-device" }, fetchImpl }), /nem található/);
  const selected = await fetchGoveeClimate(now, { env: { ...env, GOVEE_DEVICE_ID: " Other-Device " }, fetchImpl });
  assert.equal(selected.id, "other-device");
  assert.ok(sameGoveeDevice(sensor.device, " TEST-DEVICE "));
  assert.ok(!sameGoveeDevice(sensor.device, selected.id));
  assert.notEqual(goveeArchiveKey(sensor.device), goveeArchiveKey(selected.id));
  assert.equal(goveeArchiveKey(sensor.device), goveeArchiveKey(" TEST-DEVICE "));
});

test("offline or incomplete reports are skipped and a legitimate zero Celsius is kept", async () => {
  for (const list of [[capability("online", false), ...properties.slice(1)], properties.slice(0, 2),
    [properties[0], capability("sensorTemperature", null), properties[2]]]) {
    await assert.rejects(() => fetchGoveeClimate(now, { env, fetchImpl: mockApi([sensor], list) }));
  }
  const zero = await fetchGoveeClimate(now, { env, fetchImpl: mockApi([sensor], [properties[0], capability("sensorTemperature", 32), properties[2]]) });
  assert.equal(zero.temperatureC, 0);
  assert.equal(await fetchGoveeClimate(now, { env: {}, fetchImpl: () => assert.fail("unconfigured sensors are not queried") }), null);
});

test("the history merges only valid past samples, keeping the real query time of the latest sample in a slot", () => {
  const rows = [
    { timestamp: "2026-12-11T09:00:00Z", temperature: 8, humidity: 60 },
    { timestamp: "2026-12-11T09:15:00Z", temperature: 9.1, humidity: 63 },
    { timestamp: "2026-12-11T10:00:00Z", temperature: 30, humidity: 70 },
    { timestamp: "2026-12-11T09:00:30Z", temperature: null, humidity: 60 },
    { timestamp: "2024-12-11T09:00:00Z", temperature: 20, humidity: 60 },
  ];
  const govee = { updatedAt: now.toISOString(), temperatureC: 9.3, humidityPct: 63.6 };
  assert.deepEqual(mergeGoveeHistory([rows], govee, now), [
    { timestamp: "2026-12-11T09:00:00.000Z", temperature: 8, humidity: 60 },
    { timestamp: now.toISOString(), temperature: 9.3, humidity: 63.6 },
  ]);
});
