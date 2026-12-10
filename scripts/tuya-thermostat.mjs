import { createHash, createHmac } from "node:crypto";
import { TUYA_THERMOSTAT_SOURCE as SOURCE } from "./data-sources/tuya-thermostat-source.mjs";

const EMPTY_HASH = createHash("sha256").update("").digest("hex");
const DAY_MS = 86_400_000;
const TOKEN_PATH = "/v1.0/token?grant_type=1";

function requestHeaders({ clientId, clientSecret }, path, timestamp, token = "") {
  const t = String(timestamp);
  const stringToSign = `GET\n${EMPTY_HASH}\n\n${path}`;
  const sign = createHmac("sha256", clientSecret).update(clientId + token + t + stringToSign).digest("hex").toUpperCase();
  return { client_id: clientId, sign, t, sign_method: "HMAC-SHA256", Accept: "application/json", ...(token ? { access_token: token } : {}) };
}

async function tuyaGet(credentials, path, fetchImpl, clock, token) {
  let response;
  try {
    response = await fetchImpl(new URL(path, SOURCE.endpoint), {
      method: "GET", headers: requestHeaders(credentials, path, clock(), token),
      signal: AbortSignal.timeout(8_000), redirect: "error", cache: "no-store",
    });
  } catch {
    throw new Error("hálózati hiba vagy időtúllépés");
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json().catch(() => null);
  if (body?.success !== true) {
    // Error codes are enough for diagnostics. Never print raw messages,
    // authentication headers, tokens or device details from the provider.
    const code = String(body?.code ?? "");
    throw new Error(/^\d{1,10}$/.test(code) ? `Tuya hibakód: ${code}` : "érvénytelen API-válasz");
  }
  return body.result;
}

export async function collectTuyaThermostat({ env = process.env, previous, fetchImpl = fetch, clock = Date.now, log = console.log } = {}) {
  const clientId = env.TUYA_CLIENT_ID?.trim();
  const clientSecret = env.TUYA_CLIENT_SECRET?.trim();
  const deviceId = env.TUYA_DEVICE_ID?.trim();
  if (!clientId && !clientSecret && !deviceId) return null;

  // Keep the device identity only in the collector's private history. A
  // changed device must not inherit the previous thermostat's readings.
  const deviceKey = deviceId ? createHash("sha256").update(`${SOURCE.endpoint}/${deviceId}`).digest("hex") : null;
  const retained = deviceKey && previous?.deviceKey === deviceKey && Array.isArray(previous.points) ? previous.points : [];
  let observation;
  let stage = "beállítás";
  try {
    if (!clientId || !clientSecret || !deviceId) throw new Error("hiányzik legalább egy TUYA_* titkos beállítás");
    if (!/^[\w-]{1,128}$/.test(deviceId)) throw new Error("érvénytelen eszközazonosító");
    const credentials = { clientId, clientSecret };
    stage = "token";
    const token = (await tuyaGet(credentials, TOKEN_PATH, fetchImpl, clock))?.access_token;
    if (typeof token !== "string" || !token) throw new Error("hiányzó hozzáférési token");

    stage = "mérés";
    const path = `/v2.0/cloud/thing/${encodeURIComponent(deviceId)}/shadow/properties?codes=${SOURCE.property}`;
    const reported = (await tuyaGet(credentials, path, fetchImpl, clock, token))?.properties;
    const value = Array.isArray(reported) ? reported.find((property) => property?.code === SOURCE.property) : undefined;
    const celsius = Number.isSafeInteger(value?.value) ? value.value / 10 ** SOURCE.scale : NaN;
    if (!isTemperature(celsius) || !Number.isSafeInteger(value?.time) || value.time <= 0 || !Number.isFinite(new Date(value.time).getTime())) {
      throw new Error("hiányzó vagy érvénytelen hőmérséklet-jelentés");
    }
    observation = { timestamp: new Date(value.time).toISOString(), value: celsius };
  } catch (error) {
    log(`Smart Life termosztát (${stage}): ${error.message}.`);
  }

  const now = clock();
  const earliest = now - SOURCE.retentionDays * DAY_MS;
  const observations = new Map();
  const retainedOrNew = observation ? [...retained, observation] : retained;
  for (const point of retainedOrNew) {
    const time = Date.parse(point?.timestamp);
    if (isTemperature(point?.value) && Number.isFinite(time) && time >= earliest && time <= now) {
      observations.set(time, { timestamp: new Date(time).toISOString(), value: point.value });
    }
  }
  const points = [...observations.entries()].sort(([a], [b]) => a - b).map(([, point]) => point);
  const latest = points.at(-1);
  const reportedAt = Date.parse(observation?.timestamp ?? "");
  const fresh = latest && reportedAt === Date.parse(latest.timestamp) && now - reportedAt <= SOURCE.maxAgeMinutes * 60_000;
  const status = !latest ? "unavailable" : fresh ? "ok" : "stale";
  log(`Smart Life termosztát: ${points.length} tárolt jelentés; ${status}.`);
  return {
    snapshot: { checkedAt: new Date(now).toISOString(), status, maxAgeMinutes: SOURCE.maxAgeMinutes, points },
    archive: deviceKey ? { deviceKey, points } : previous,
  };
}

function isTemperature(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= -80 && value <= 80;
}
