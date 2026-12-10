import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { collectTuyaThermostat } from "../scripts/tuya-thermostat.mjs";

const reportTime = 1796940232407;
const now = reportTime + 5 * 60_000;
const timestamp = new Date(reportTime).toISOString();
const clock = () => now;
const env = { TUYA_CLIENT_ID: "test-client", TUYA_CLIENT_SECRET: "test-key", TUYA_DEVICE_ID: "test-device" };
const token = "test-access-token";
const sha256Empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const tokenPath = "/v1.0/token?grant_type=1";
const propertyPath = `/v2.0/cloud/thing/${env.TUYA_DEVICE_ID}/shadow/properties?codes=temp_current`;
const measurement = (value, time = reportTime) => ({ code: "temp_current", type: "value", value, time });
const mockApi = (properties) => async (url) => Response.json({ success: true, result: url.pathname === "/v1.0/token"
  ? { access_token: token } : { properties } });
const collect = (options = {}) => collectTuyaThermostat({ env, clock, log: () => {}, ...options });

test("Central Europe signed GETs read temp_current and decode the thermostat's 93 as 9.3 Celsius", async () => {
  const paths = [];
  const response = mockApi([{ code: "temp_set", value: 250, time: reportTime }, measurement(93)]);
  const { snapshot, archive } = await collect({ fetchImpl: async (url, init) => {
    const path = `${url.pathname}${url.search}`;
    const auth = path === tokenPath ? "" : token;
    assert.equal(url.origin, "https://openapi.tuyaeu.com");
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.client_id, env.TUYA_CLIENT_ID);
    assert.equal(init.headers.access_token ?? "", auth);
    assert.equal(init.headers.t, String(now));
    assert.equal(init.headers.sign_method, "HMAC-SHA256");
    assert.equal(init.headers.sign, createHmac("sha256", env.TUYA_CLIENT_SECRET)
      .update(`${env.TUYA_CLIENT_ID}${auth}${now}GET\n${sha256Empty}\n\n${path}`).digest("hex").toUpperCase());
    paths.push(path);
    return response(url);
  } });
  assert.deepEqual(paths, [tokenPath, propertyPath]);
  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.checkedAt, new Date(now).toISOString());
  assert.deepEqual(snapshot.points, [{ timestamp, value: 9.3 }]);
  assert.deepEqual(archive.points, snapshot.points);
  assert.ok(!JSON.stringify(snapshot).includes(archive.deviceKey));
});

test("repeated reports are not new observations, and a failure never replaces real readings with zero", async () => {
  const fetchImpl = mockApi([measurement(93)]);
  const first = await collect({ fetchImpl });
  const again = await collect({ fetchImpl, previous: first.archive, clock: () => now + 60_000 });
  assert.deepEqual(again.snapshot.points, first.snapshot.points);
  const old = await collect({ fetchImpl, previous: again.archive, clock: () => now + 45 * 60_000 });
  assert.equal(old.snapshot.status, "stale");
  const logs = [];
  const failed = await collect({ previous: first.archive, log: (message) => logs.push(message), fetchImpl: async () => Response.json({
    success: false, code: 1106, msg: `bad credentials ${env.TUYA_CLIENT_SECRET} / ${env.TUYA_DEVICE_ID}`,
  }) });
  assert.equal(failed.snapshot.status, "stale");
  assert.deepEqual(failed.snapshot.points, first.snapshot.points);
  assert.match(logs[0], /1106/);
  for (const value of Object.values(env)) assert.ok(!logs.join("\n").includes(value));
});

test("zero and negative temperatures are valid; missing, future, or invalid reports are not", async () => {
  for (const raw of [0, -31]) {
    const result = await collect({ fetchImpl: mockApi([measurement(raw)]) });
    assert.equal(result.snapshot.points[0].value, raw / 10);
  }
  for (const properties of [[], [measurement(null)], [measurement(true)], [measurement(93, null)], [measurement(93, now + 1)], [measurement(930)]]) {
    const { snapshot } = await collect({ fetchImpl: mockApi(properties) });
    assert.equal(snapshot.status, "unavailable");
    assert.deepEqual(snapshot.points, []);
  }
});

test("credentials are optional and a new device does not inherit archived observations", async () => {
  const neverFetch = async () => { assert.fail("No network access should be attempted"); };
  assert.equal(await collect({ env: {}, fetchImpl: neverFetch }), null);
  const first = await collect({ fetchImpl: mockApi([measurement(93)]) });
  const changed = await collect({ env: { ...env, TUYA_DEVICE_ID: "other-device" }, previous: first.archive, fetchImpl: mockApi([]) });
  assert.equal(changed.snapshot.status, "unavailable");
  assert.deepEqual(changed.snapshot.points, []);
  const logs = [];
  let calls = 0;
  const partial = await collect({ env: { TUYA_DEVICE_ID: env.TUYA_DEVICE_ID }, previous: first.archive,
    fetchImpl: async () => { calls++; return Response.error(); }, log: (line) => logs.push(line) });
  assert.equal(calls, 0);
  assert.match(logs[0], /hiányzik/);
  assert.deepEqual(partial.snapshot.points, first.snapshot.points);
});
