import { isValidClimateValues } from "./climateValidity.mjs";

const HOUR_MS = 60 * 60_000;
const LOOKBACK_MS = 3 * HOUR_MS;
const FRESH_MS = HOUR_MS;
const TARGET_TOLERANCE_MS = 35 * 60_000;
const LATEST_TOLERANCE_MS = 30 * 60_000;
const MAX_SAMPLE_GAP_MS = HOUR_MS;

export function freshSensorClimate(latest, nowMs = Date.now()) {
  const temperature = latest?.temperature;
  const humidity = latest?.humidity;
  if (!isValidClimateValues(temperature?.value, humidity?.value)) return null;
  const times = [temperature, humidity].map(({ timestamp }) => Date.parse(timestamp));
  if (!Number.isFinite(nowMs) || times.some((time) => !Number.isFinite(time) || time > nowMs || nowMs - time > 30 * 60_000)
    || Math.abs(times[0] - times[1]) > 5 * 60_000) return null;
  return { temperatureC: temperature.value, humidityPct: humidity.value };
}

// Magnus saturation pressure over water (hPa); use the same approximation
// for the dew point and the actual water vapour density.
function magnusLogRatio(temperatureC, humidityPct) {
  if (!isValidClimateValues(temperatureC, humidityPct) || temperatureC <= -45 || temperatureC >= 80) return null;
  return Math.log(humidityPct / 100) + 17.62 * temperatureC / (243.12 + temperatureC);
}

export function absoluteHumidityGm3(temperatureC, humidityPct) {
  const gamma = magnusLogRatio(temperatureC, humidityPct);
  if (gamma === null) return null;
  const vapourPressureHpa = 6.112 * Math.exp(gamma);
  return 216.679 * vapourPressureHpa / (273.15 + temperatureC);
}

export function dewPointC(temperatureC, humidityPct) {
  const gamma = magnusLogRatio(temperatureC, humidityPct);
  if (gamma === null) return null;
  const result = 243.12 * gamma / (17.62 - gamma);
  return Number.isFinite(result) ? result : null;
}

export function recentClimateChange(history, current, nowMs = Date.now()) {
  const currentMs = Date.parse(current?.updatedAt ?? "");
  if (!isValidClimateValues(current?.temperatureC, current?.humidityPct)
    || !Number.isFinite(currentMs) || !Number.isFinite(nowMs)
    || currentMs > nowMs + 5 * 60_000 || nowMs - currentMs > FRESH_MS) {
    return { status: "stale" };
  }

  const samples = (Array.isArray(history) ? history : [])
    .map((sample) => ({ ...sample, timeMs: Date.parse(sample?.timestamp ?? "") }))
    .filter((sample) => Number.isFinite(sample.timeMs)
      && sample.timeMs <= currentMs && isValidClimateValues(sample.temperature, sample.humidity))
    .sort((a, b) => a.timeMs - b.timeMs);
  const latest = samples.at(-1);
  if (!latest || currentMs - latest.timeMs > LATEST_TOLERANCE_MS
    || Math.abs(latest.temperature - current.temperatureC) > 0.11
    || Math.abs(latest.humidity - current.humidityPct) > 0.11) {
    return { status: "insufficient" };
  }

  const targetMs = currentMs - LOOKBACK_MS;
  const baseline = samples.reduce((best, sample) =>
    Math.abs(sample.timeMs - targetMs) < Math.abs((best?.timeMs ?? Infinity) - targetMs) ? sample : best, null);
  if (!baseline || Math.abs(baseline.timeMs - targetMs) > TARGET_TOLERANCE_MS) {
    return { status: "insufficient" };
  }
  const interval = samples.filter((sample) => sample.timeMs >= baseline.timeMs && sample.timeMs <= latest.timeMs);
  if (interval.some((sample, index) => index > 0 && sample.timeMs - interval[index - 1].timeMs > MAX_SAMPLE_GAP_MS)) {
    return { status: "insufficient" };
  }

  return {
    status: "ok",
    temperatureDeltaC: current.temperatureC - baseline.temperature,
    humidityDeltaPoints: current.humidityPct - baseline.humidity,
    from: new Date(baseline.timeMs).toISOString(),
    to: current.updatedAt,
  };
}
