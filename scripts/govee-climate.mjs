import { createHash, randomUUID } from "node:crypto";
import { isValidClimateValues } from "../shared/climateValidity.mjs";
import { DATA_SOURCE_ENDPOINTS } from "./data-sources/endpoints.mjs";
import { normalizeGoveeTemperature } from "./govee-temperature.mjs";

const deviceKey = (id) => typeof id === "string" ? id.trim().toUpperCase() : "";
const rawNumber = (value) => typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
const retentionMs = 370 * 86_400_000;
const bucketMs = 5 * 60_000;

export const sameGoveeDevice = (first, second) => Boolean(deviceKey(first)) && deviceKey(first) === deviceKey(second);
export const goveeArchiveKey = (id) => createHash("sha256").update(deviceKey(id)).digest("hex");

export async function fetchGoveeClimate(now, { env = process.env, fetchImpl = fetch } = {}) {
  const key = env.GOVEE_API_KEY?.trim();
  if (!key) return null;
  const headers = { "Content-Type": "application/json", "Govee-API-Key": key };
  async function request(url, stage, init = {}) {
    let response;
    try { response = await fetchImpl(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(8_000) }); }
    catch { throw new Error(`${stage}: hálózati hiba vagy időtúllépés.`); }
    if (!response.ok) throw new Error(`${stage}: HTTP ${response.status}.`);
    const body = await response.json().catch(() => null);
    if (!body || (body.code != null && Number(body.code) !== 200)) throw new Error(`${stage}: sikertelen API-válasz.`);
    return body;
  }

  const devicesBody = await request(DATA_SOURCE_ENDPOINTS.govee.devicesApi, "eszközlista");
  const devices = devicesBody.data ?? devicesBody.payload;
  if (!Array.isArray(devices)) throw new Error("Érvénytelen Govee eszközlista.");
  const id = deviceKey(env.GOVEE_DEVICE_ID);
  const sku = deviceKey(env.GOVEE_DEVICE_SKU);
  const matches = devices.filter((item) => deviceKey(item?.device) && deviceKey(item.sku) && (id ? sameGoveeDevice(item.device, id)
    : sku ? deviceKey(item.sku) === sku : item.capabilities?.some((capability) => capability.instance === "sensorTemperature")));
  if (!matches.length) throw new Error("A beállított Govee mérő nem található a fiókban.");
  if (!id && sku && matches.length > 1) throw new Error("Több ilyen modell van a fiókban; adj meg GOVEE_DEVICE_ID-t.");
  const device = matches[0];

  const stateBody = await request(DATA_SOURCE_ENDPOINTS.govee.stateApi, "állapotlekérés", {
    method: "POST",
    body: JSON.stringify({ requestId: randomUUID(), payload: { sku: device.sku, device: device.device } }),
  });
  const capabilities = stateBody.payload?.capabilities;
  if (!Array.isArray(capabilities)) throw new Error("Hiányzó Govee állapotadatok.");
  const state = (instance) => capabilities.find((item) => item?.instance === instance)?.state?.value;
  // Offline states may contain cached readings, not a new sample.
  if (state("online") === false) throw new Error("A Govee mérő offline; nem rögzítünk új mintát.");
  const unit = device.capabilities?.find((item) => item.instance === "sensorTemperature")?.parameters?.unit ?? "";
  const temperatureC = normalizeGoveeTemperature(rawNumber(state("sensorTemperature")), unit);
  const humidityPct = rawNumber(state("sensorHumidity"));
  if (!isValidClimateValues(temperatureC, humidityPct) || temperatureC < -80 || temperatureC > 80) {
    throw new Error("Hiányzó vagy érvénytelen klímamérés; a hibás minta kihagyva.");
  }
  const battery = rawNumber(capabilities.find((item) => /battery/i.test(item?.instance ?? ""))?.state?.value);
  return {
    id: device.device,
    sku: device.sku,
    name: device.deviceName || device.sku,
    room: env.GOVEE_ROOM_NAME?.trim() || device.deviceName || "Otthon",
    temperatureC,
    humidityPct,
    batteryPct: Number.isFinite(battery) ? battery : 100,
    updatedAt: now.toISOString(),
  };
}

// Store the API query time, not an invented measurement time. Retain the
// newest observation in each historic five-minute slot as before.
export function mergeGoveeHistory(collections, current, now) {
  const latest = now.getTime();
  const slots = new Map();
  for (const collection of [...collections, [{ timestamp: current.updatedAt, temperature: current.temperatureC, humidity: current.humidityPct }]]) {
    for (const item of Array.isArray(collection) ? collection : []) {
      const time = Date.parse(item?.timestamp ?? "");
      if (!Number.isFinite(time) || time > latest || time < latest - retentionMs || !isValidClimateValues(item?.temperature, item?.humidity)
        || item.temperature < -80 || item.temperature > 80) continue;
      const slot = Math.floor(time / bucketMs) * bucketMs;
      if (!slots.has(slot) || time >= Date.parse(slots.get(slot).timestamp)) {
        slots.set(slot, { timestamp: new Date(time).toISOString(), temperature: item.temperature, humidity: item.humidity });
      }
    }
  }
  return [...slots.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
}

export function goveeSensorSnapshot(device, points, now) {
  return { model: device.sku, room: device.room, checkedAt: now.toISOString(), status: "ok", points };
}
