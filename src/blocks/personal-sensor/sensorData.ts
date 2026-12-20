import { dateFromInput, endOfWeek, startOfWeek, timestampInPeriod } from "../../dateUtils";
import { addCalendarDays, addCalendarMonths, dateKey, startOfDay } from "../../timeZone";
import { isValidClimateValues } from "../../../shared/climateValidity.mjs";
import type { BatteryTemperaturePoint, PeriodKey } from "../../types";
import type { GoveeReading, PersonalSensorData, SensorChartPoint, SensorMetric, SensorPoint, ThermostatReading } from "./types";

const SENSOR_METRICS: SensorMetric[] = ["pm25", "pm10", "temperature", "humidity", "pressure", "indoorTemperature",
  "goveeTemperature", "goveeHumidity", "batteryTemperature", "absoluteHumidity", "goveeAbsoluteHumidity"];
const TEMPERATURE_METRICS = ["temperature", "indoorTemperature", "goveeTemperature", "batteryTemperature"] as const;
const sampleSlotMs = 10 * 60_000;
const sampleSlotStart = (time: number) => Math.floor(time / sampleSlotMs) * sampleSlotMs;

export function sensorMetricGroup(key: SensorMetric) {
  if (key === "pm25" || key === "pm10") return "particulate";
  if (key === "indoorTemperature" || key === "goveeTemperature" || key === "batteryTemperature") return "temperature";
  if (key === "goveeAbsoluteHumidity") return "absoluteHumidity";
  return key === "goveeHumidity" ? "humidity" : key;
}

export function currentTemperatures(data: PersonalSensorData | null, now: number) {
  const temperature = (sample: ThermostatReading | undefined, maxAgeMinutes: number, stale = false) => {
    const time = Date.parse(sample?.timestamp ?? "");
    if (!sample || !Number.isFinite(sample.value) || !Number.isFinite(time) || time > now) return null;
    return { ...sample, stale: stale || now - time > maxAgeMinutes * 60_000 };
  };
  const thermostat = data?.thermostat;
  const govee = data?.govee;
  const indoor = Array.isArray(thermostat?.points) ? thermostat.points.at(-1) : undefined;
  const smallHouse = Array.isArray(govee?.points) ? govee.points.at(-1) : undefined;
  return {
    outside: temperature(data?.latest?.temperature, 30),
    largeHouse: temperature(indoor, thermostat?.maxAgeMinutes ?? 45, thermostat?.status !== "ok"),
    smallHouse: temperature(smallHouse && { value: smallHouse.temperature, timestamp: smallHouse.timestamp }, 45, govee?.status !== "ok"),
  };
}

function readingsInChartSlots<T extends { timestamp: string }>(points: T[], now: number, values: (point: T) => Omit<SensorPoint, "timestamp"> | null): SensorPoint[] {
  const slots = new Map<number, { time: number; point: SensorPoint }>();
  for (const point of points) {
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time) || time > now) continue;
    const slot = sampleSlotStart(time);
    if (time < (slots.get(slot)?.time ?? -Infinity)) continue;
    const reading = values(point);
    if (reading) slots.set(slot, { time, point: { timestamp: new Date(slot).toISOString(), ...reading } });
  }
  return [...slots.values()].map(({ point }) => point);
}

export function thermostatSensorPoints(points: ThermostatReading[], now = Date.now()): SensorPoint[] {
  return readingsInChartSlots(points, now, (point) => Number.isFinite(point.value) ? {
    indoorTemperature: point.value, observedAt: { indoorTemperature: point.timestamp },
  } : null);
}

export function goveeSensorPoints(points: GoveeReading[], now = Date.now()): SensorPoint[] {
  return readingsInChartSlots(points, now, ({ temperature, humidity }) => isValidClimateValues(temperature, humidity) ? {
    goveeTemperature: temperature, goveeHumidity: humidity,
  } : null);
}

export function batterySensorPoints(points: BatteryTemperaturePoint[], now = Date.now()): SensorPoint[] {
  return points.flatMap(({ timestamp, valueC }) => {
    const time = Date.parse(timestamp);
    return Number.isFinite(valueC) && Number.isFinite(time) && time <= now
      ? [{ timestamp, batteryTemperature: valueC, observedAt: { batteryTemperature: timestamp } }] : [];
  });
}

/** Align only the readout, not the line paths. A sample from one source
 * cannot replace a missing value from another. */
export function sensorChartReadout(series: { key: SensorMetric; data: SensorChartPoint[] }[]) {
  const byTime = new Map<string, SensorChartPoint>();
  for (const { key, data } of series) for (const point of data) {
    const value = point[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const slot: SensorChartPoint = byTime.get(point.timestamp) ?? { timestamp: point.timestamp };
    slot[key] = value;
    if (point.ranges?.[key]) (slot.ranges ??= {})[key] = point.ranges[key];
    byTime.set(point.timestamp, slot);
  }
  return [...byTime.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

type TimedSensorPoint = { point: SensorChartPoint; time: number };

/** Compare real observations in the same slot without snapping the battery line
 * to the outdoor sampling grid. A directly selected measurement takes priority. */
export function temperatureSlotReadout(active: TimedSensorPoint, readings: TimedSensorPoint[]): SensorChartPoint {
  const start = sampleSlotStart(active.time);
  const result = { ...active.point, timestamp: new Date(start).toISOString() };
  let batteryTimestamp = result.batteryTemperature === undefined ? undefined : active.point.timestamp;
  for (let index = readings.length - 1; index >= 0; index--) {
    const { point, time } = readings[index];
    if (time < start) break;
    if (time >= start + sampleSlotMs) continue;
    for (const key of TEMPERATURE_METRICS) if (result[key] === undefined && point[key] !== undefined) {
      result[key] = point[key];
      if (key === "batteryTemperature") batteryTimestamp = point.timestamp;
    }
  }
  if (batteryTimestamp) result.observedAt = { ...result.observedAt, batteryTemperature: batteryTimestamp };
  return result;
}

// The arrow represents the net change between two real measurements, not a
// claim that values moved continuously in the same direction for an hour.
export function recentSensorTrend(
  points: SensorPoint[], metric: SensorMetric,
  latest: { value: number; timestamp: string } | undefined, now = Date.now(),
): { delta: number; from: string; to: string } | null {
  const latestMs = Date.parse(latest?.timestamp ?? "");
  if (!latest || !Number.isFinite(latest.value) || !Number.isFinite(latestMs)
    || latestMs > now || now - latestMs > 30 * 60_000) return null;
  const target = latestMs - 60 * 60_000;
  const samples = points.flatMap((point) => {
    const timestamp = point.observedAt?.[metric];
    const time = Date.parse(timestamp ?? "");
    const value = point[metric];
    return timestamp && Number.isFinite(time) && time >= target - 15 * 60_000 && time <= latestMs
      && typeof value === "number" && Number.isFinite(value) ? [{ timestamp, time, value }] : [];
  }).sort((a, b) => a.time - b.time);
  const final = samples.at(-1);
  if (!final || final.time !== latestMs || final.value !== latest.value) return null;
  const baseline = samples.reduce<typeof samples[number] | null>((best, sample) =>
    Math.abs(sample.time - target) < Math.abs((best?.time ?? Infinity) - target) ? sample : best, null);
  if (!baseline || Math.abs(baseline.time - target) > 15 * 60_000 || baseline.time >= latestMs) return null;
  const interval = samples.filter((sample) => sample.time >= baseline.time);
  if (interval.length < 4 || interval.some((sample, index) => index > 0 && sample.time - interval[index - 1].time > 25 * 60_000)) return null;
  return { delta: latest.value - baseline.value, from: baseline.timestamp, to: latest.timestamp };
}

export function sensorPeriodBounds(period: PeriodKey, anchor: Date, from: string, to: string): [number, number] {
  if (period === "custom" && from && to) return [dateFromInput(from).getTime(), dateFromInput(to, true).getTime() + 1];
  if (period === "week") return [startOfWeek(anchor).getTime(), endOfWeek(anchor).getTime() + 1];
  const start = period === "year" ? dateFromInput(`${dateKey(anchor).slice(0, 4)}-01-01`)
    : period === "month" ? dateFromInput(`${dateKey(anchor).slice(0, 7)}-01`) : startOfDay(anchor);
  const end = period === "year" ? addCalendarMonths(start, 12) : period === "month" ? addCalendarMonths(start, 1) : addCalendarDays(start, 1);
  return [start.getTime(), end.getTime()];
}

export type SensorChart = {
  data: SensorChartPoint[];
  start: number;
  end: number;
  resolution: "sample" | "hour" | "day";
  gapMs: number;
};

export function sensorChartData(points: SensorPoint[], period: PeriodKey, anchor: Date, from: string, to: string, now = Date.now()): SensorChart {
  const [start, end] = sensorPeriodBounds(period, anchor, from, to);
  const days = (end - start) / 86_400_000;
  const resolution = period === "day" || (period === "custom" && days <= 2.1) ? "sample"
    : period === "week" || (period === "custom" && days <= 14.1) ? "hour" : "day";
  const groups = new Map<number, Partial<Record<SensorMetric, { total: number; count: number; min: number; max: number }>>>();
  for (const point of points) {
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time) || time > now || !timestampInPeriod(point.timestamp, period, anchor, from, to)) continue;
    const groupTime = resolution === "sample" ? time : resolution === "hour" ? Math.floor(time / 3_600_000) * 3_600_000 : startOfDay(point.timestamp).getTime();
    const group = groups.get(groupTime) ?? {};
    for (const metric of SENSOR_METRICS) {
      const value = point[metric];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const observedAt = point.observedAt?.[metric];
      if (observedAt && !(Date.parse(observedAt) <= now)) continue;
      const stats = group[metric];
      if (stats) {
        stats.total += value;
        stats.count++;
        stats.min = Math.min(stats.min, value);
        stats.max = Math.max(stats.max, value);
      } else group[metric] = { total: value, count: 1, min: value, max: value };
    }
    if (Object.keys(group).length) groups.set(groupTime, group);
  }
  const data = [...groups.entries()].sort(([a], [b]) => a - b).map(([groupTime, group]) => {
    const values: SensorChartPoint = { timestamp: new Date(groupTime).toISOString() };
    for (const metric of SENSOR_METRICS) {
      const stats = group[metric];
      if (!stats) continue;
      values[metric] = stats.total / stats.count;
      if (period === "month") (values.ranges ??= {})[metric] = { min: stats.min, max: stats.max };
    }
    return values;
  });
  return { data, start, end, resolution, gapMs: resolution === "sample" ? 15 * 60_000 : resolution === "hour" ? 90 * 60_000 : 36 * 3_600_000 };
}
